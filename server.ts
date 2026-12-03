import busboy from 'busboy';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import JSZip from 'jszip';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { build as viteBuild, createServer as createViteServer } from 'vite';
import { WebSocket, WebSocketServer } from 'ws';
import {
  ALL_PERMISSIONS,
  db,
  enrollUserInStarterServers,
  hashPassword,
  initDatabase,
  UPLOADS_DIR,
  verifyPassword,
} from './server/db.ts';

interface AuthedUser {
  id: string;
  username: string;
  displayName: string;
  email: string;
  avatarUrl: string | null;
  bio: string;
  customStatus: string;
  statusMode: string;
  theme: string;
  publicKeyJwk: string;
  encryptedPrivateKey: string;
}

interface AuthedRequest extends Request {
  user?: AuthedUser;
  authToken?: string;
}

interface VoiceParticipant {
  userId: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
  muted: boolean;
  deafened: boolean;
  speaking: boolean;
}

const app = express();
app.set('trust proxy', 1);

// Streaming file upload MUST sit before express.json() so multipart binary streams without buffering
const downloadTickets = new Map<string, { fileId: string; userId: string; expiresAt: number }>();

function getTokenFromHeader(req: Request): string | null {
  const auth = req.headers.authorization;
  if (!auth || !auth.startsWith('Bearer ')) return null;
  return auth.slice(7).trim();
}

function getUserByToken(token: string | null): AuthedUser | null {
  if (!token) return null;
  const now = Date.now();
  const row = db
    .prepare(
      `SELECT u.id, u.username, u.display_name, u.email, u.avatar_url, u.bio, u.custom_status,
              u.status_mode, u.theme, u.public_key_jwk, u.encrypted_private_key
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token = ? AND s.expires_at > ?`
    )
    .get(token, now) as Record<string, unknown> | undefined;

  if (!row) return null;
  return {
    id: String(row.id),
    username: String(row.username),
    displayName: String(row.display_name),
    email: String(row.email),
    avatarUrl: row.avatar_url ? String(row.avatar_url) : null,
    bio: String(row.bio ?? ''),
    customStatus: String(row.custom_status ?? ''),
    statusMode: String(row.status_mode ?? 'online'),
    theme: String(row.theme ?? 'dark'),
    publicKeyJwk: String(row.public_key_jwk),
    encryptedPrivateKey: String(row.encrypted_private_key ?? ''),
  };
}

function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  const token = getTokenFromHeader(req);
  const user = getUserByToken(token);
  if (!user || !token) {
    res.status(401).json({ error: 'Oturum doğrulaması gerekli.' });
    return;
  }
  req.user = user;
  req.authToken = token;
  next();
}

// Real-time WebSocket state
const userSockets = new Map<string, Set<WebSocket>>();
const voiceChannels = new Map<string, Map<string, VoiceParticipant>>();

function getOnlineUserIds(): string[] {
  const online: string[] = [];
  for (const [uid, sockets] of userSockets.entries()) {
    if (sockets.size > 0) online.push(uid);
  }
  return online;
}

function sendToUser(userId: string, payload: unknown): void {
  const sockets = userSockets.get(userId);
  if (!sockets) return;
  const raw = JSON.stringify(payload);
  for (const ws of sockets) {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(raw);
    }
  }
}

function broadcastAll(payload: unknown): void {
  const raw = JSON.stringify(payload);
  for (const sockets of userSockets.values()) {
    for (const ws of sockets) {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(raw);
      }
    }
  }
}

function broadcastServerMembers(serverId: string, payload: unknown): void {
  const members = db
    .prepare('SELECT user_id FROM server_members WHERE server_id = ?')
    .all(serverId) as { user_id: string }[];
  for (const m of members) {
    sendToUser(m.user_id, payload);
  }
}

function getAllVoiceStateSnapshot(): Record<string, VoiceParticipant[]> {
  const result: Record<string, VoiceParticipant[]> = {};
  for (const [channelId, participants] of voiceChannels.entries()) {
    result[channelId] = Array.from(participants.values());
  }
  return result;
}

function getMemberPermissions(serverId: string, userId: string): {
  isMember: boolean;
  isBanned: boolean;
  isMuted: boolean;
  permissions: string[];
} {
  const ban = db
    .prepare('SELECT 1 FROM server_bans WHERE server_id = ? AND user_id = ?')
    .get(serverId, userId);
  if (ban) {
    return { isMember: false, isBanned: true, isMuted: true, permissions: [] };
  }

  const srv = db.prepare('SELECT owner_id FROM servers WHERE id = ?').get(serverId) as
    | { owner_id: string }
    | undefined;
  if (!srv) {
    return { isMember: false, isBanned: false, isMuted: false, permissions: [] };
  }

  const member = db
    .prepare(
      `SELECT sm.is_muted, r.permissions
       FROM server_members sm
       JOIN roles r ON r.id = sm.role_id
       WHERE sm.server_id = ? AND sm.user_id = ?`
    )
    .get(serverId, userId) as { is_muted: number; permissions: string } | undefined;

  if (!member) {
    return { isMember: false, isBanned: false, isMuted: false, permissions: [] };
  }

  if (srv.owner_id === userId) {
    return {
      isMember: true,
      isBanned: false,
      isMuted: Boolean(member.is_muted),
      permissions: [...ALL_PERMISSIONS],
    };
  }

  let parsed: string[] = [];
  try {
    parsed = JSON.parse(member.permissions) as string[];
  } catch {
    parsed = [];
  }
  return {
    isMember: true,
    isBanned: false,
    isMuted: Boolean(member.is_muted),
    permissions: parsed,
  };
}

function hasPerm(perms: string[], required: string): boolean {
  return perms.includes('ADMINISTRATOR') || perms.includes(required);
}

function createNotification(
  userId: string,
  type: string,
  title: string,
  body: string,
  linkTarget: Record<string, unknown> = {}
): void {
  const id = `ntf_${crypto.randomUUID()}`;
  const now = Date.now();
  db.prepare(
    `INSERT INTO notifications (id, user_id, type, title, body, link_target, is_read, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 0, ?)`
  ).run(id, userId, type, title, body, JSON.stringify(linkTarget), now);

  sendToUser(userId, {
    type: 'notification:new',
    notification: {
      id,
      type,
      title,
      body,
      linkTarget,
      isRead: false,
      createdAt: now,
    },
  });
}

// Streaming Unlimited-Capacity File Upload Endpoint
app.post('/api/files/upload', requireAuth, (req: AuthedRequest, res: Response) => {
  const user = req.user!;
  const isAvatar = req.query.avatar === '1' ? 1 : 0;
  const serverId = typeof req.query.serverId === 'string' ? req.query.serverId : null;
  const channelId = typeof req.query.channelId === 'string' ? req.query.channelId : null;

  const bb = busboy({ headers: req.headers });
  let fileSaved = false;
  let responded = false;

  bb.on('file', (_fieldname, fileStream, info) => {
    if (fileSaved) {
      fileStream.resume();
      return;
    }
    fileSaved = true;

    const originalName = path.basename(info.filename || 'dosya').slice(0, 180);
    const mimeType = info.mimeType || 'application/octet-stream';
    const fileId = `fil_${crypto.randomUUID()}`;
    const ext = path.extname(originalName).replace(/[^a-zA-Z0-9.]/g, '').slice(0, 12);
    const storageName = `${fileId}${ext}`;
    const targetPath = path.resolve(UPLOADS_DIR, storageName);

    if (!targetPath.startsWith(UPLOADS_DIR + path.sep)) {
      fileStream.resume();
      if (!responded) {
        responded = true;
        res.status(400).json({ error: 'Geçersiz dosya yolu.' });
      }
      return;
    }

    if (isAvatar && !mimeType.startsWith('image/')) {
      fileStream.resume();
      if (!responded) {
        responded = true;
        res.status(400).json({ error: 'Profil fotoğrafı için yalnızca görsel dosyaları yüklenebilir.' });
      }
      return;
    }

    let sizeBytes = 0;
    const writeStream = fs.createWriteStream(targetPath);

    fileStream.on('data', (chunk: Buffer) => {
      sizeBytes += chunk.length;
    });

    fileStream.pipe(writeStream);

    writeStream.on('finish', () => {
      const now = Date.now();
      db.prepare(
        `INSERT INTO files (id, uploader_id, original_name, mime_type, size_bytes, storage_name, is_avatar, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(fileId, user.id, originalName, mimeType, sizeBytes, storageName, isAvatar, now);

      if (!isAvatar) {
        db.prepare(
          `INSERT INTO analytics_events (id, event_type, user_id, server_id, channel_id, bytes, duration_sec, created_at)
           VALUES (?, 'file_uploaded', ?, ?, ?, ?, 0, ?)`
        ).run(`ana_${crypto.randomUUID()}`, user.id, serverId, channelId, sizeBytes, now);
      }

      if (!responded) {
        responded = true;
        res.status(201).json({
          id: fileId,
          originalName,
          mimeType,
          sizeBytes,
          avatarUrl: isAvatar ? `/api/avatars/${fileId}` : undefined,
        });
      }
    });

    writeStream.on('error', () => {
      if (!responded) {
        responded = true;
        res.status(500).json({ error: 'Dosya diske yazılırken hata oluştu.' });
      }
    });
  });

  bb.on('finish', () => {
    if (!fileSaved && !responded) {
      responded = true;
      res.status(400).json({ error: 'Yüklenecek dosya bulunamadı.' });
    }
  });

  bb.on('error', () => {
    if (!responded) {
      responded = true;
      res.status(400).json({ error: 'Dosya yükleme akışı okunamadı.' });
    }
  });

  req.pipe(bb);
});

app.use(express.json({ limit: '10mb' }));

// Static self-contained website ZIP download endpoint
app.get('/api/export-zip', async (_req: Request, res: Response) => {
  try {
    const rootDir = path.resolve(process.cwd());
    const distDir = path.resolve(rootDir, 'dist');
    const distIndex = path.join(distDir, 'index.html');

    if (!fs.existsSync(distIndex)) {
      await viteBuild();
    }

    const zip = new JSZip();

    const addDirectoryRecursive = (baseDir: string, currentRel: string) => {
      const absDir = currentRel ? path.resolve(baseDir, currentRel) : baseDir;
      if (currentRel && !absDir.startsWith(baseDir + path.sep)) return;
      if (!fs.existsSync(absDir)) return;
      const entries = fs.readdirSync(absDir, { withFileTypes: true });
      for (const entry of entries) {
        if (entry.name.startsWith('.')) continue;
        const childRel = currentRel ? path.posix.join(currentRel, entry.name) : entry.name;
        const childAbs = path.resolve(baseDir, childRel);
        if (!childAbs.startsWith(baseDir + path.sep)) continue;
        if (entry.isDirectory()) {
          addDirectoryRecursive(baseDir, childRel);
        } else if (entry.isFile()) {
          zip.file(childRel, fs.readFileSync(childAbs), { createFolders: false });
        }
      }
    };

    addDirectoryRecursive(distDir, '');

    zip.file(
      'OKU_BENI.txt',
      [
        'TRDiscord — Tam Statik Web Sitesi Paketi',
        '=========================================',
        '',
        'Nasil Acilir?',
        '1. Bu ZIP dosyasini bir klasore cikartin (Tumunu Ayikla).',
        '2. Klasor icindeki "index.html" dosyasina cift tiklayin.',
        '3. Kurulum, Node.js veya sunucu gerekmez.',
        '',
        'Yayinlama:',
        'Bu klasorun tamamini (index.html + src/) herhangi bir statik web',
        'hosting servisine (GitHub Pages, Netlify, Vercel, Nginx vb.)',
        'dogrudan yukleyebilirsiniz.',
      ].join('\r\n'),
      { createFolders: false }
    );

    const buffer = await zip.generateAsync({
      type: 'nodebuffer',
      compression: 'DEFLATE',
      compressionOptions: { level: 6 },
      platform: 'DOS',
    });

    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', 'attachment; filename="trdiscord-site.zip"');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Length', String(buffer.length));
    res.send(buffer);
  } catch {
    res.status(500).json({ error: 'Statik site ZIP arşivi oluşturulurken bir hata oluştu.' });
  }
});

// Public avatar serving (validated image files only)
app.get('/api/avatars/:fileId', (req: Request, res: Response) => {
  const row = db
    .prepare('SELECT storage_name, mime_type FROM files WHERE id = ? AND is_avatar = 1')
    .get(req.params.fileId) as { storage_name: string; mime_type: string } | undefined;

  if (!row) {
    res.status(404).json({ error: 'Avatar bulunamadı.' });
    return;
  }
  const filePath = path.resolve(UPLOADS_DIR, row.storage_name);
  if (!filePath.startsWith(UPLOADS_DIR + path.sep) || !fs.existsSync(filePath)) {
    res.status(404).json({ error: 'Dosya bulunamadı.' });
    return;
  }
  res.setHeader('Content-Type', row.mime_type);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'public, max-age=86400');
  fs.createReadStream(filePath).pipe(res);
});

// One-time download ticket for large streaming downloads
app.post('/api/files/:fileId/ticket', requireAuth, (req: AuthedRequest, res: Response) => {
  const fileId = String(req.params.fileId);
  const exists = db.prepare('SELECT id FROM files WHERE id = ?').get(fileId);
  if (!exists) {
    res.status(404).json({ error: 'Dosya bulunamadı.' });
    return;
  }
  const ticket = crypto.randomBytes(24).toString('hex');
  downloadTickets.set(ticket, {
    fileId,
    userId: req.user!.id,
    expiresAt: Date.now() + 60_000,
  });
  res.json({ ticket, url: `/api/files/${fileId}?ticket=${ticket}` });
});

app.get('/api/files/:fileId', (req: Request, res: Response) => {
  const fileId = String(req.params.fileId);
  const ticket = typeof req.query.ticket === 'string' ? req.query.ticket : null;
  const headerUser = getUserByToken(getTokenFromHeader(req));

  let authorized = Boolean(headerUser);
  if (!authorized && ticket) {
    const entry = downloadTickets.get(ticket);
    if (entry && entry.fileId === fileId && entry.expiresAt > Date.now()) {
      authorized = true;
    }
  }

  if (!authorized) {
    res.status(401).json({ error: 'Dosyaya erişim yetkiniz yok.' });
    return;
  }

  const row = db
    .prepare('SELECT original_name, mime_type, size_bytes, storage_name FROM files WHERE id = ?')
    .get(fileId) as
    | { original_name: string; mime_type: string; size_bytes: number; storage_name: string }
    | undefined;

  if (!row) {
    res.status(404).json({ error: 'Dosya bulunamadı.' });
    return;
  }

  const filePath = path.resolve(UPLOADS_DIR, row.storage_name);
  if (!filePath.startsWith(UPLOADS_DIR + path.sep) || !fs.existsSync(filePath)) {
    res.status(404).json({ error: 'Dosya diskte bulunamadı.' });
    return;
  }

  res.setHeader('Content-Type', row.mime_type);
  res.setHeader('Content-Length', String(row.size_bytes));
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (req.query.download === '1') {
    const safeName = encodeURIComponent(row.original_name);
    res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${safeName}`);
  }
  fs.createReadStream(filePath).pipe(res);
});

// Auth routes
app.post('/api/auth/register', (req: Request, res: Response) => {
  const { username, displayName, email, password, publicKeyJwk, encryptedPrivateKey } = req.body ?? {};
  if (
    typeof username !== 'string' ||
    typeof displayName !== 'string' ||
    typeof email !== 'string' ||
    typeof password !== 'string' ||
    typeof publicKeyJwk !== 'string'
  ) {
    res.status(400).json({ error: 'Tüm zorunlu alanları doldurun.' });
    return;
  }

  const cleanUsername = username.trim().toLowerCase();
  const cleanEmail = email.trim().toLowerCase();
  const cleanDisplay = displayName.trim();

  if (!/^[a-z0-9_]{3,24}$/.test(cleanUsername)) {
    res.status(400).json({ error: 'Kullanıcı adı 3-24 karakter arasında olmalı ve yalnızca harf, rakam veya _ içermelidir.' });
    return;
  }
  if (!cleanDisplay || cleanDisplay.length > 40) {
    res.status(400).json({ error: 'Görünen ad 1-40 karakter olmalıdır.' });
    return;
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    res.status(400).json({ error: 'Geçerli bir e-posta adresi girin.' });
    return;
  }
  if (password.length < 6) {
    res.status(400).json({ error: 'Şifre en az 6 karakter olmalıdır.' });
    return;
  }

  const existing = db
    .prepare('SELECT id FROM users WHERE username = ? OR email = ?')
    .get(cleanUsername, cleanEmail);
  if (existing) {
    res.status(409).json({ error: 'Bu kullanıcı adı veya e-posta zaten kayıtlı.' });
    return;
  }

  const userId = `usr_${crypto.randomUUID()}`;
  const now = Date.now();
  const passHash = hashPassword(password);

  db.prepare(
    `INSERT INTO users (id, username, display_name, email, password_hash, bio, custom_status, status_mode, theme, public_key_jwk, encrypted_private_key, is_system, created_at)
     VALUES (?, ?, ?, ?, ?, '', 'TRDiscord kullanıyor', 'online', 'dark', ?, ?, 0, ?)`
  ).run(userId, cleanUsername, cleanDisplay, cleanEmail, passHash, publicKeyJwk, String(encryptedPrivateKey ?? ''), now);

  enrollUserInStarterServers(userId);

  const token = crypto.randomBytes(32).toString('hex');
  db.prepare('INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)').run(
    token,
    userId,
    now,
    now + 30 * 86_400_000
  );

  const user = getUserByToken(token);
  broadcastAll({ type: 'directory:updated' });
  res.status(201).json({ token, user });
});

app.post('/api/auth/login', (req: Request, res: Response) => {
  const { identifier, password } = req.body ?? {};
  if (typeof identifier !== 'string' || typeof password !== 'string') {
    res.status(400).json({ error: 'Kullanıcı adı/e-posta ve şifre gereklidir.' });
    return;
  }

  const clean = identifier.trim().toLowerCase();
  const row = db
    .prepare('SELECT id, password_hash, is_system FROM users WHERE username = ? OR email = ?')
    .get(clean, clean) as { id: string; password_hash: string; is_system: number } | undefined;

  if (!row || row.is_system === 1 || !verifyPassword(password, row.password_hash)) {
    res.status(401).json({ error: 'Kullanıcı adı/e-posta veya şifre hatalı.' });
    return;
  }

  const now = Date.now();
  const token = crypto.randomBytes(32).toString('hex');
  db.prepare('INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)').run(
    token,
    row.id,
    now,
    now + 30 * 86_400_000
  );

  const user = getUserByToken(token);
  res.json({ token, user });
});

app.post('/api/auth/logout', requireAuth, (req: AuthedRequest, res: Response) => {
  if (req.authToken) {
    db.prepare('DELETE FROM sessions WHERE token = ?').run(req.authToken);
  }
  res.json({ ok: true });
});

app.get('/api/auth/me', requireAuth, (req: AuthedRequest, res: Response) => {
  res.json({ user: req.user });
});

app.patch('/api/profile', requireAuth, (req: AuthedRequest, res: Response) => {
  const user = req.user!;
  const { displayName, bio, customStatus, statusMode, theme, avatarUrl } = req.body ?? {};

  const nextDisplay =
    typeof displayName === 'string' && displayName.trim().length > 0
      ? displayName.trim().slice(0, 40)
      : user.displayName;
  const nextBio = typeof bio === 'string' ? bio.trim().slice(0, 240) : user.bio;
  const nextCustomStatus =
    typeof customStatus === 'string' ? customStatus.trim().slice(0, 80) : user.customStatus;
  const validModes = ['online', 'idle', 'dnd', 'offline'];
  const nextMode =
    typeof statusMode === 'string' && validModes.includes(statusMode) ? statusMode : user.statusMode;
  const nextTheme = theme === 'light' || theme === 'dark' ? theme : user.theme;
  const nextAvatar =
    avatarUrl === null
      ? null
      : typeof avatarUrl === 'string' && (avatarUrl.startsWith('/api/avatars/') || avatarUrl.startsWith('/src/assets/'))
        ? avatarUrl
        : user.avatarUrl;

  db.prepare(
    `UPDATE users
     SET display_name = ?, bio = ?, custom_status = ?, status_mode = ?, theme = ?, avatar_url = ?
     WHERE id = ?`
  ).run(nextDisplay, nextBio, nextCustomStatus, nextMode, nextTheme, nextAvatar, user.id);

  const updated = getUserByToken(req.authToken ?? null);
  broadcastAll({
    type: 'user:updated',
    user: {
      id: user.id,
      username: user.username,
      displayName: nextDisplay,
      avatarUrl: nextAvatar,
      bio: nextBio,
      customStatus: nextCustomStatus,
      statusMode: nextMode,
    },
  });
  res.json({ user: updated });
});

// Servers & Channels
app.get('/api/servers', requireAuth, (req: AuthedRequest, res: Response) => {
  const userId = req.user!.id;
  const servers = db
    .prepare(
      `SELECT s.id, s.name, s.description, s.icon_url, s.owner_id, s.invite_code, s.created_at,
              sm.role_id, sm.is_muted, r.name as role_name, r.color as role_color, r.permissions as role_permissions
       FROM servers s
       JOIN server_members sm ON sm.server_id = s.id AND sm.user_id = ?
       JOIN roles r ON r.id = sm.role_id
       LEFT JOIN server_bans sb ON sb.server_id = s.id AND sb.user_id = ?
       WHERE sb.user_id IS NULL
       ORDER BY s.created_at ASC`
    )
    .all(userId, userId) as Record<string, unknown>[];

  const getChannels = db.prepare(
    'SELECT id, server_id, name, type, topic, position, e2ee_key_b64 FROM channels WHERE server_id = ? ORDER BY position ASC, created_at ASC'
  );
  const getRoles = db.prepare(
    'SELECT id, server_id, name, color, position, permissions, is_default FROM roles WHERE server_id = ? ORDER BY position DESC'
  );
  const getMemberCount = db.prepare('SELECT COUNT(*) as cnt FROM server_members WHERE server_id = ?');

  const payload = servers.map((s) => {
    const sid = String(s.id);
    const isOwner = String(s.owner_id) === userId;
    const perms = isOwner ? [...ALL_PERMISSIONS] : (JSON.parse(String(s.role_permissions)) as string[]);
    const channels = (getChannels.all(sid) as Record<string, unknown>[]).map((c) => ({
      id: String(c.id),
      serverId: String(c.server_id),
      name: String(c.name),
      type: String(c.type),
      topic: String(c.topic ?? ''),
      position: Number(c.position),
      e2eeKeyB64: String(c.e2ee_key_b64),
    }));
    const roles = (getRoles.all(sid) as Record<string, unknown>[]).map((r) => ({
      id: String(r.id),
      serverId: String(r.server_id),
      name: String(r.name),
      color: String(r.color),
      position: Number(r.position),
      permissions: JSON.parse(String(r.permissions)) as string[],
      isDefault: Boolean(r.is_default),
    }));
    const cnt = getMemberCount.get(sid) as { cnt: number };

    return {
      id: sid,
      name: String(s.name),
      description: String(s.description ?? ''),
      iconUrl: s.icon_url ? String(s.icon_url) : null,
      ownerId: String(s.owner_id),
      inviteCode: String(s.invite_code),
      myRole: {
        id: String(s.role_id),
        name: String(s.role_name),
        color: String(s.role_color),
        permissions: perms,
        isMuted: Boolean(s.is_muted),
      },
      memberCount: cnt.cnt,
      channels,
      roles,
    };
  });

  res.json({ servers: payload });
});

app.get('/api/servers/discover', requireAuth, (req: AuthedRequest, res: Response) => {
  const userId = req.user!.id;
  const rows = db
    .prepare(
      `SELECT s.id, s.name, s.description, s.icon_url, s.invite_code,
              (SELECT COUNT(*) FROM server_members sm2 WHERE sm2.server_id = s.id) as member_count
       FROM servers s
       WHERE s.is_public = 1
         AND s.id NOT IN (SELECT server_id FROM server_members WHERE user_id = ?)
         AND s.id NOT IN (SELECT server_id FROM server_bans WHERE user_id = ?)`
    )
    .all(userId, userId) as Record<string, unknown>[];

  res.json({
    servers: rows.map((r) => ({
      id: String(r.id),
      name: String(r.name),
      description: String(r.description ?? ''),
      iconUrl: r.icon_url ? String(r.icon_url) : null,
      inviteCode: String(r.invite_code),
      memberCount: Number(r.member_count),
    })),
  });
});

app.post('/api/servers', requireAuth, (req: AuthedRequest, res: Response) => {
  const user = req.user!;
  const { name, description, iconUrl } = req.body ?? {};
  if (typeof name !== 'string' || !name.trim()) {
    res.status(400).json({ error: 'Sunucu adı zorunludur.' });
    return;
  }
  const cleanName = name.trim().slice(0, 50);
  const cleanDesc = typeof description === 'string' ? description.trim().slice(0, 200) : '';
  const serverId = `srv_${crypto.randomUUID()}`;
  const inviteCode = crypto.randomBytes(4).toString('hex').toUpperCase();
  const now = Date.now();

  const validIcon =
    typeof iconUrl === 'string' && (iconUrl.startsWith('/api/avatars/') || iconUrl.startsWith('/src/assets/'))
      ? iconUrl
      : null;

  db.prepare(
    `INSERT INTO servers (id, name, description, icon_url, owner_id, invite_code, is_public, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 1, ?)`
  ).run(serverId, cleanName, cleanDesc, validIcon, user.id, inviteCode, now);

  const adminRoleId = `rol_${crypto.randomUUID()}`;
  const modRoleId = `rol_${crypto.randomUUID()}`;
  const memberRoleId = `rol_${crypto.randomUUID()}`;

  db.prepare(
    `INSERT INTO roles (id, server_id, name, color, position, permissions, is_default)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(adminRoleId, serverId, 'Kurucu', '#F59E0B', 100, JSON.stringify(ALL_PERMISSIONS), 0);

  db.prepare(
    `INSERT INTO roles (id, server_id, name, color, position, permissions, is_default)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(
    modRoleId,
    serverId,
    'Moderatör',
    '#10B981',
    50,
    JSON.stringify(['MANAGE_CHANNELS', 'MANAGE_MESSAGES', 'KICK_MEMBERS', 'MUTE_MEMBERS', 'SEND_MESSAGES']),
    0
  );

  db.prepare(
    `INSERT INTO roles (id, server_id, name, color, position, permissions, is_default)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(memberRoleId, serverId, 'Üye', '#6366F1', 10, JSON.stringify(['SEND_MESSAGES']), 1);

  db.prepare(
    `INSERT INTO server_members (server_id, user_id, role_id, is_muted, joined_at)
     VALUES (?, ?, ?, 0, ?)`
  ).run(serverId, user.id, adminRoleId, now);

  const textChannelId = `chn_${crypto.randomUUID()}`;
  const voiceChannelId = `chn_${crypto.randomUUID()}`;

  db.prepare(
    `INSERT INTO channels (id, server_id, name, type, topic, position, e2ee_key_b64, created_at)
     VALUES (?, ?, 'genel-sohbet', 'text', 'Uçtan uca şifreli genel sohbet kanalı', 0, ?, ?)`
  ).run(textChannelId, serverId, crypto.randomBytes(32).toString('base64'), now);

  db.prepare(
    `INSERT INTO channels (id, server_id, name, type, topic, position, e2ee_key_b64, created_at)
     VALUES (?, ?, 'Sesli Sohbet', 'voice', 'Topluluk sesli iletişim odası', 1, ?, ?)`
  ).run(voiceChannelId, serverId, crypto.randomBytes(32).toString('base64'), now);

  db.prepare(
    `INSERT INTO audit_logs (id, server_id, actor_id, target_user_id, action, details, created_at)
     VALUES (?, ?, ?, NULL, 'SERVER_CREATED', ?, ?)`
  ).run(`aud_${crypto.randomUUID()}`, serverId, user.id, `"${cleanName}" sunucusu oluşturuldu`, now);

  res.status(201).json({ serverId, defaultChannelId: textChannelId });
});

app.post('/api/servers/join', requireAuth, (req: AuthedRequest, res: Response) => {
  const user = req.user!;
  const { inviteCode, serverId } = req.body ?? {};

  const srv = (
    typeof inviteCode === 'string' && inviteCode.trim()
      ? db.prepare('SELECT id, name FROM servers WHERE UPPER(invite_code) = ?').get(inviteCode.trim().toUpperCase())
      : typeof serverId === 'string'
        ? db.prepare('SELECT id, name FROM servers WHERE id = ?').get(serverId)
        : undefined
  ) as { id: string; name: string } | undefined;

  if (!srv) {
    res.status(404).json({ error: 'Sunucu veya davet kodu bulunamadı.' });
    return;
  }

  const banned = db
    .prepare('SELECT 1 FROM server_bans WHERE server_id = ? AND user_id = ?')
    .get(srv.id, user.id);
  if (banned) {
    res.status(403).json({ error: 'Bu sunucudan yasaklandığınız için katılamazsınız.' });
    return;
  }

  const defRole = db
    .prepare('SELECT id FROM roles WHERE server_id = ? AND is_default = 1 LIMIT 1')
    .get(srv.id) as { id: string } | undefined;

  if (!defRole) {
    res.status(500).json({ error: 'Sunucu varsayılan rolü bulunamadı.' });
    return;
  }

  db.prepare(
    'INSERT OR IGNORE INTO server_members (server_id, user_id, role_id, is_muted, joined_at) VALUES (?, ?, ?, 0, ?)'
  ).run(srv.id, user.id, defRole.id, Date.now());

  broadcastServerMembers(srv.id, { type: 'server:updated', serverId: srv.id });
  res.json({ serverId: srv.id, name: srv.name });
});

app.get('/api/servers/:serverId/members', requireAuth, (req: AuthedRequest, res: Response) => {
  const serverId = String(req.params.serverId);
  const access = getMemberPermissions(serverId, req.user!.id);
  if (!access.isMember) {
    res.status(403).json({ error: 'Bu sunucunun üye listesine erişim yetkiniz yok.' });
    return;
  }

  const rows = db
    .prepare(
      `SELECT u.id, u.username, u.display_name, u.avatar_url, u.bio, u.custom_status, u.status_mode,
              u.public_key_jwk, u.is_system,
              sm.role_id, sm.is_muted, sm.joined_at,
              r.name as role_name, r.color as role_color, r.position as role_position
       FROM server_members sm
       JOIN users u ON u.id = sm.user_id
       JOIN roles r ON r.id = sm.role_id
       WHERE sm.server_id = ?
       ORDER BY r.position DESC, u.display_name ASC`
    )
    .all(serverId) as Record<string, unknown>[];

  const onlineIds = new Set(getOnlineUserIds());
  res.json({
    members: rows.map((r) => ({
      id: String(r.id),
      username: String(r.username),
      displayName: String(r.display_name),
      avatarUrl: r.avatar_url ? String(r.avatar_url) : null,
      bio: String(r.bio ?? ''),
      customStatus: String(r.custom_status ?? ''),
      statusMode: String(r.status_mode ?? 'online'),
      isOnline: Boolean(r.is_system) || (onlineIds.has(String(r.id)) && String(r.status_mode) !== 'offline'),
      publicKeyJwk: String(r.public_key_jwk),
      roleId: String(r.role_id),
      roleName: String(r.role_name),
      roleColor: String(r.role_color),
      rolePosition: Number(r.role_position),
      isMuted: Boolean(r.is_muted),
      joinedAt: Number(r.joined_at),
    })),
  });
});

app.post('/api/servers/:serverId/channels', requireAuth, (req: AuthedRequest, res: Response) => {
  const serverId = String(req.params.serverId);
  const access = getMemberPermissions(serverId, req.user!.id);
  if (!access.isMember || !hasPerm(access.permissions, 'MANAGE_CHANNELS')) {
    res.status(403).json({ error: 'Kanal oluşturma yetkiniz bulunmuyor.' });
    return;
  }

  const { name, type, topic } = req.body ?? {};
  if (typeof name !== 'string' || !name.trim() || (type !== 'text' && type !== 'voice')) {
    res.status(400).json({ error: 'Geçerli bir kanal adı ve türü (yazılı/sesli) girin.' });
    return;
  }

  const cleanName =
    type === 'text'
      ? name
          .trim()
          .toLowerCase()
          .replace(/\s+/g, '-')
          .replace(/[^a-z0-9ğüşıöç-]/gi, '')
          .slice(0, 32) || 'yeni-kanal'
      : name.trim().slice(0, 32);

  const channelId = `chn_${crypto.randomUUID()}`;
  const now = Date.now();
  const maxPos = db
    .prepare('SELECT COALESCE(MAX(position), 0) as mp FROM channels WHERE server_id = ?')
    .get(serverId) as { mp: number };
  const e2eeKeyB64 = crypto.randomBytes(32).toString('base64');

  db.prepare(
    `INSERT INTO channels (id, server_id, name, type, topic, position, e2ee_key_b64, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(channelId, serverId, cleanName, type, typeof topic === 'string' ? topic.trim().slice(0, 140) : '', maxPos.mp + 1, e2eeKeyB64, now);

  db.prepare(
    `INSERT INTO audit_logs (id, server_id, actor_id, target_user_id, action, details, created_at)
     VALUES (?, ?, ?, NULL, 'CHANNEL_CREATED', ?, ?)`
  ).run(`aud_${crypto.randomUUID()}`, serverId, req.user!.id, `${type === 'voice' ? 'Sesli' : 'Yazılı'} kanal oluşturuldu: ${cleanName}`, now);

  broadcastServerMembers(serverId, { type: 'server:updated', serverId });
  res.status(201).json({
    channel: {
      id: channelId,
      serverId,
      name: cleanName,
      type,
      topic: typeof topic === 'string' ? topic.trim().slice(0, 140) : '',
      position: maxPos.mp + 1,
      e2eeKeyB64,
    },
  });
});

app.delete('/api/servers/:serverId/channels/:channelId', requireAuth, (req: AuthedRequest, res: Response) => {
  const serverId = String(req.params.serverId);
  const channelId = String(req.params.channelId);
  const access = getMemberPermissions(serverId, req.user!.id);
  if (!access.isMember || !hasPerm(access.permissions, 'MANAGE_CHANNELS')) {
    res.status(403).json({ error: 'Kanal silme yetkiniz yok.' });
    return;
  }

  db.prepare('DELETE FROM channels WHERE id = ? AND server_id = ?').run(channelId, serverId);
  db.prepare(
    `INSERT INTO audit_logs (id, server_id, actor_id, target_user_id, action, details, created_at)
     VALUES (?, ?, ?, NULL, 'CHANNEL_DELETED', ?, ?)`
  ).run(`aud_${crypto.randomUUID()}`, serverId, req.user!.id, `Kanal silindi (${channelId})`, Date.now());

  broadcastServerMembers(serverId, { type: 'server:updated', serverId });
  res.json({ ok: true });
});

// Roles & RBAC management
app.post('/api/servers/:serverId/roles', requireAuth, (req: AuthedRequest, res: Response) => {
  const serverId = String(req.params.serverId);
  const access = getMemberPermissions(serverId, req.user!.id);
  if (!access.isMember || !hasPerm(access.permissions, 'MANAGE_ROLES')) {
    res.status(403).json({ error: 'Rol oluşturma yetkiniz yok.' });
    return;
  }

  const { name, color, permissions } = req.body ?? {};
  if (typeof name !== 'string' || !name.trim()) {
    res.status(400).json({ error: 'Rol adı zorunludur.' });
    return;
  }

  const validPerms = Array.isArray(permissions)
    ? permissions.filter((p) => typeof p === 'string' && (ALL_PERMISSIONS as readonly string[]).includes(p))
    : ['SEND_MESSAGES'];
  const cleanColor = typeof color === 'string' && /^#[0-9a-fA-F]{6}$/.test(color) ? color : '#6366F1';
  const roleId = `rol_${crypto.randomUUID()}`;

  db.prepare(
    `INSERT INTO roles (id, server_id, name, color, position, permissions, is_default)
     VALUES (?, ?, ?, ?, 30, ?, 0)`
  ).run(roleId, serverId, name.trim().slice(0, 30), cleanColor, JSON.stringify(validPerms));

  db.prepare(
    `INSERT INTO audit_logs (id, server_id, actor_id, target_user_id, action, details, created_at)
     VALUES (?, ?, ?, NULL, 'ROLE_CREATED', ?, ?)`
  ).run(`aud_${crypto.randomUUID()}`, serverId, req.user!.id, `"${name.trim()}" rolü oluşturuldu`, Date.now());

  broadcastServerMembers(serverId, { type: 'server:updated', serverId });
  res.status(201).json({ id: roleId });
});

app.patch('/api/servers/:serverId/roles/:roleId', requireAuth, (req: AuthedRequest, res: Response) => {
  const serverId = String(req.params.serverId);
  const roleId = String(req.params.roleId);
  const access = getMemberPermissions(serverId, req.user!.id);
  if (!access.isMember || !hasPerm(access.permissions, 'MANAGE_ROLES')) {
    res.status(403).json({ error: 'Rol düzenleme yetkiniz yok.' });
    return;
  }

  const { name, color, permissions } = req.body ?? {};
  const existing = db.prepare('SELECT * FROM roles WHERE id = ? AND server_id = ?').get(roleId, serverId) as
    | Record<string, unknown>
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Rol bulunamadı.' });
    return;
  }

  const nextName = typeof name === 'string' && name.trim() ? name.trim().slice(0, 30) : String(existing.name);
  const nextColor =
    typeof color === 'string' && /^#[0-9a-fA-F]{6}$/.test(color) ? color : String(existing.color);
  const nextPerms = Array.isArray(permissions)
    ? JSON.stringify(
        permissions.filter((p) => typeof p === 'string' && (ALL_PERMISSIONS as readonly string[]).includes(p))
      )
    : String(existing.permissions);

  db.prepare('UPDATE roles SET name = ?, color = ?, permissions = ? WHERE id = ? AND server_id = ?').run(
    nextName,
    nextColor,
    nextPerms,
    roleId,
    serverId
  );

  broadcastServerMembers(serverId, { type: 'server:updated', serverId });
  res.json({ ok: true });
});

app.delete('/api/servers/:serverId/roles/:roleId', requireAuth, (req: AuthedRequest, res: Response) => {
  const serverId = String(req.params.serverId);
  const roleId = String(req.params.roleId);
  const access = getMemberPermissions(serverId, req.user!.id);
  if (!access.isMember || !hasPerm(access.permissions, 'MANAGE_ROLES')) {
    res.status(403).json({ error: 'Rol silme yetkiniz yok.' });
    return;
  }

  const role = db
    .prepare('SELECT is_default, name FROM roles WHERE id = ? AND server_id = ?')
    .get(roleId, serverId) as { is_default: number; name: string } | undefined;
  if (!role || role.is_default === 1) {
    res.status(400).json({ error: 'Varsayılan üye rolü silinemez.' });
    return;
  }

  const defRole = db
    .prepare('SELECT id FROM roles WHERE server_id = ? AND is_default = 1 LIMIT 1')
    .get(serverId) as { id: string } | undefined;
  if (defRole) {
    db.prepare('UPDATE server_members SET role_id = ? WHERE server_id = ? AND role_id = ?').run(
      defRole.id,
      serverId,
      roleId
    );
  }
  db.prepare('DELETE FROM roles WHERE id = ? AND server_id = ?').run(roleId, serverId);
  broadcastServerMembers(serverId, { type: 'server:updated', serverId });
  res.json({ ok: true });
});

app.patch('/api/servers/:serverId/members/:targetUserId/role', requireAuth, (req: AuthedRequest, res: Response) => {
  const serverId = String(req.params.serverId);
  const targetUserId = String(req.params.targetUserId);
  const access = getMemberPermissions(serverId, req.user!.id);
  if (!access.isMember || !hasPerm(access.permissions, 'MANAGE_ROLES')) {
    res.status(403).json({ error: 'Üye rolü değiştirme yetkiniz yok.' });
    return;
  }

  const { roleId } = req.body ?? {};
  const role = db
    .prepare('SELECT id, name FROM roles WHERE id = ? AND server_id = ?')
    .get(roleId, serverId) as { id: string; name: string } | undefined;
  if (!role) {
    res.status(404).json({ error: 'Rol bulunamadı.' });
    return;
  }

  db.prepare('UPDATE server_members SET role_id = ? WHERE server_id = ? AND user_id = ?').run(
    role.id,
    serverId,
    targetUserId
  );

  db.prepare(
    `INSERT INTO audit_logs (id, server_id, actor_id, target_user_id, action, details, created_at)
     VALUES (?, ?, ?, ?, 'ROLE_ASSIGNED', ?, ?)`
  ).run(`aud_${crypto.randomUUID()}`, serverId, req.user!.id, targetUserId, `${role.name} rolü atandı`, Date.now());

  createNotification(
    targetUserId,
    'role_assigned',
    'Rolünüz Güncellendi',
    `Sunucuda size "${role.name}" rolü atandı.`,
    { view: 'server', serverId }
  );

  broadcastServerMembers(serverId, { type: 'server:updated', serverId });
  res.json({ ok: true });
});

// Moderation & Audit Log
app.get('/api/servers/:serverId/moderation/overview', requireAuth, (req: AuthedRequest, res: Response) => {
  const serverId = String(req.params.serverId);
  const access = getMemberPermissions(serverId, req.user!.id);
  const canModerate =
    hasPerm(access.permissions, 'KICK_MEMBERS') ||
    hasPerm(access.permissions, 'BAN_MEMBERS') ||
    hasPerm(access.permissions, 'MUTE_MEMBERS') ||
    hasPerm(access.permissions, 'MANAGE_MESSAGES') ||
    hasPerm(access.permissions, 'MANAGE_ROLES');

  if (!access.isMember || !canModerate) {
    res.status(403).json({ error: 'Moderasyon paneline erişim yetkiniz yok.' });
    return;
  }

  const bans = db
    .prepare(
      `SELECT sb.user_id, sb.reason, sb.created_at, u.username, u.display_name, u.avatar_url
       FROM server_bans sb
       JOIN users u ON u.id = sb.user_id
       WHERE sb.server_id = ?
       ORDER BY sb.created_at DESC`
    )
    .all(serverId) as Record<string, unknown>[];

  const logs = db
    .prepare(
      `SELECT al.id, al.action, al.details, al.created_at,
              actor.display_name as actor_name, actor.username as actor_username,
              target.display_name as target_name, target.username as target_username
       FROM audit_logs al
       JOIN users actor ON actor.id = al.actor_id
       LEFT JOIN users target ON target.id = al.target_user_id
       WHERE al.server_id = ?
       ORDER BY al.created_at DESC
       LIMIT 60`
    )
    .all(serverId) as Record<string, unknown>[];

  res.json({
    bans: bans.map((b) => ({
      userId: String(b.user_id),
      username: String(b.username),
      displayName: String(b.display_name),
      avatarUrl: b.avatar_url ? String(b.avatar_url) : null,
      reason: String(b.reason ?? ''),
      createdAt: Number(b.created_at),
    })),
    auditLogs: logs.map((l) => ({
      id: String(l.id),
      action: String(l.action),
      details: String(l.details ?? ''),
      actorName: String(l.actor_name),
      actorUsername: String(l.actor_username),
      targetName: l.target_name ? String(l.target_name) : null,
      createdAt: Number(l.created_at),
    })),
  });
});

app.post('/api/servers/:serverId/moderation/kick', requireAuth, (req: AuthedRequest, res: Response) => {
  const serverId = String(req.params.serverId);
  const access = getMemberPermissions(serverId, req.user!.id);
  if (!access.isMember || !hasPerm(access.permissions, 'KICK_MEMBERS')) {
    res.status(403).json({ error: 'Üye atma yetkiniz yok.' });
    return;
  }

  const { targetUserId, reason } = req.body ?? {};
  const srv = db.prepare('SELECT owner_id, name FROM servers WHERE id = ?').get(serverId) as
    | { owner_id: string; name: string }
    | undefined;
  if (!srv || targetUserId === srv.owner_id || targetUserId === req.user!.id) {
    res.status(400).json({ error: 'Bu kullanıcı sunucudan atılamaz.' });
    return;
  }

  db.prepare('DELETE FROM server_members WHERE server_id = ? AND user_id = ?').run(serverId, targetUserId);
  const now = Date.now();
  db.prepare(
    `INSERT INTO audit_logs (id, server_id, actor_id, target_user_id, action, details, created_at)
     VALUES (?, ?, ?, ?, 'MEMBER_KICKED', ?, ?)`
  ).run(`aud_${crypto.randomUUID()}`, serverId, req.user!.id, targetUserId, String(reason ?? 'Kural ihlali'), now);

  db.prepare(
    `INSERT INTO analytics_events (id, event_type, user_id, server_id, created_at)
     VALUES (?, 'mod_action', ?, ?, ?)`
  ).run(`ana_${crypto.randomUUID()}`, req.user!.id, serverId, now);

  createNotification(
    targetUserId,
    'moderation',
    'Sunucudan Çıkarıldınız',
    `"${srv.name}" sunucusundan çıkarıldınız. Sebep: ${String(reason || 'Moderatör kararı')}`
  );

  sendToUser(targetUserId, { type: 'server:removed', serverId });
  broadcastServerMembers(serverId, { type: 'server:updated', serverId });
  res.json({ ok: true });
});

app.post('/api/servers/:serverId/moderation/ban', requireAuth, (req: AuthedRequest, res: Response) => {
  const serverId = String(req.params.serverId);
  const access = getMemberPermissions(serverId, req.user!.id);
  if (!access.isMember || !hasPerm(access.permissions, 'BAN_MEMBERS')) {
    res.status(403).json({ error: 'Üye yasaklama yetkiniz yok.' });
    return;
  }

  const { targetUserId, reason } = req.body ?? {};
  const srv = db.prepare('SELECT owner_id, name FROM servers WHERE id = ?').get(serverId) as
    | { owner_id: string; name: string }
    | undefined;
  if (!srv || targetUserId === srv.owner_id || targetUserId === req.user!.id) {
    res.status(400).json({ error: 'Bu kullanıcı yasaklanamaz.' });
    return;
  }

  const now = Date.now();
  db.prepare(
    `INSERT OR REPLACE INTO server_bans (server_id, user_id, banned_by, reason, created_at)
     VALUES (?, ?, ?, ?, ?)`
  ).run(serverId, targetUserId, req.user!.id, String(reason ?? 'Topluluk kuralları ihlali'), now);
  db.prepare('DELETE FROM server_members WHERE server_id = ? AND user_id = ?').run(serverId, targetUserId);

  db.prepare(
    `INSERT INTO audit_logs (id, server_id, actor_id, target_user_id, action, details, created_at)
     VALUES (?, ?, ?, ?, 'MEMBER_BANNED', ?, ?)`
  ).run(`aud_${crypto.randomUUID()}`, serverId, req.user!.id, targetUserId, String(reason ?? 'Yasaklandı'), now);

  db.prepare(
    `INSERT INTO analytics_events (id, event_type, user_id, server_id, created_at)
     VALUES (?, 'mod_action', ?, ?, ?)`
  ).run(`ana_${crypto.randomUUID()}`, req.user!.id, serverId, now);

  createNotification(
    targetUserId,
    'moderation',
    'Sunucudan Yasaklandınız',
    `"${srv.name}" sunucusundan yasaklandınız. Sebep: ${String(reason || 'Moderatör kararı')}`
  );

  sendToUser(targetUserId, { type: 'server:removed', serverId });
  broadcastServerMembers(serverId, { type: 'server:updated', serverId });
  res.json({ ok: true });
});

app.delete('/api/servers/:serverId/moderation/ban/:targetUserId', requireAuth, (req: AuthedRequest, res: Response) => {
  const serverId = String(req.params.serverId);
  const targetUserId = String(req.params.targetUserId);
  const access = getMemberPermissions(serverId, req.user!.id);
  if (!access.isMember || !hasPerm(access.permissions, 'BAN_MEMBERS')) {
    res.status(403).json({ error: 'Yasak kaldırma yetkiniz yok.' });
    return;
  }

  db.prepare('DELETE FROM server_bans WHERE server_id = ? AND user_id = ?').run(serverId, targetUserId);
  db.prepare(
    `INSERT INTO audit_logs (id, server_id, actor_id, target_user_id, action, details, created_at)
     VALUES (?, ?, ?, ?, 'BAN_REVOKED', 'Kullanıcı yasağı kaldırıldı', ?)`
  ).run(`aud_${crypto.randomUUID()}`, serverId, req.user!.id, targetUserId, Date.now());

  res.json({ ok: true });
});

app.post('/api/servers/:serverId/moderation/mute', requireAuth, (req: AuthedRequest, res: Response) => {
  const serverId = String(req.params.serverId);
  const access = getMemberPermissions(serverId, req.user!.id);
  if (!access.isMember || !hasPerm(access.permissions, 'MUTE_MEMBERS')) {
    res.status(403).json({ error: 'Susturma yetkiniz yok.' });
    return;
  }

  const { targetUserId, muted } = req.body ?? {};
  const srv = db.prepare('SELECT owner_id, name FROM servers WHERE id = ?').get(serverId) as
    | { owner_id: string; name: string }
    | undefined;
  if (!srv || targetUserId === srv.owner_id) {
    res.status(400).json({ error: 'Sunucu kurucusu susturulamaz.' });
    return;
  }

  const nextMuted = muted ? 1 : 0;
  db.prepare('UPDATE server_members SET is_muted = ? WHERE server_id = ? AND user_id = ?').run(
    nextMuted,
    serverId,
    targetUserId
  );

  const now = Date.now();
  db.prepare(
    `INSERT INTO audit_logs (id, server_id, actor_id, target_user_id, action, details, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(
    `aud_${crypto.randomUUID()}`,
    serverId,
    req.user!.id,
    targetUserId,
    nextMuted ? 'MEMBER_MUTED' : 'MEMBER_UNMUTED',
    nextMuted ? 'Kullanıcı yazma/konuşma susturması aldı' : 'Susturma kaldırıldı',
    now
  );

  db.prepare(
    `INSERT INTO analytics_events (id, event_type, user_id, server_id, created_at)
     VALUES (?, 'mod_action', ?, ?, ?)`
  ).run(`ana_${crypto.randomUUID()}`, req.user!.id, serverId, now);

  createNotification(
    targetUserId,
    'moderation',
    nextMuted ? 'Sunucuda Susturuldunuz' : 'Susturmanız Kaldırıldı',
    `"${srv.name}" sunucusunda moderatör tarafından işlem yapıldı.`
  );

  broadcastServerMembers(serverId, { type: 'server:updated', serverId });
  res.json({ ok: true });
});

// Messages (Channel & DM)
function formatMessageRow(r: Record<string, unknown>) {
  return {
    id: String(r.id),
    channelId: r.channel_id ? String(r.channel_id) : null,
    dmThreadId: r.dm_thread_id ? String(r.dm_thread_id) : null,
    senderId: String(r.sender_id),
    senderUsername: String(r.sender_username),
    senderDisplayName: String(r.sender_display_name),
    senderAvatarUrl: r.sender_avatar_url ? String(r.sender_avatar_url) : null,
    senderRoleColor: r.role_color ? String(r.role_color) : null,
    senderRoleName: r.role_name ? String(r.role_name) : null,
    ciphertext: String(r.ciphertext),
    iv: String(r.iv),
    isEncrypted: Boolean(r.is_encrypted),
    attachment: r.attachment_id
      ? {
          id: String(r.attachment_id),
          originalName: String(r.attachment_name),
          mimeType: String(r.attachment_mime),
          sizeBytes: Number(r.attachment_size),
        }
      : null,
    editedAt: r.edited_at ? Number(r.edited_at) : null,
    createdAt: Number(r.created_at),
  };
}

app.get('/api/channels/:channelId/messages', requireAuth, (req: AuthedRequest, res: Response) => {
  const channelId = String(req.params.channelId);
  const channel = db.prepare('SELECT id, server_id FROM channels WHERE id = ?').get(channelId) as
    | { id: string; server_id: string }
    | undefined;
  if (!channel) {
    res.status(404).json({ error: 'Kanal bulunamadı.' });
    return;
  }

  const access = getMemberPermissions(channel.server_id, req.user!.id);
  if (!access.isMember) {
    res.status(403).json({ error: 'Bu kanala erişim yetkiniz yok.' });
    return;
  }

  const rows = db
    .prepare(
      `SELECT m.*, u.username as sender_username, u.display_name as sender_display_name, u.avatar_url as sender_avatar_url,
              r.color as role_color, r.name as role_name,
              f.original_name as attachment_name, f.mime_type as attachment_mime, f.size_bytes as attachment_size
       FROM messages m
       JOIN users u ON u.id = m.sender_id
       LEFT JOIN server_members sm ON sm.server_id = ? AND sm.user_id = m.sender_id
       LEFT JOIN roles r ON r.id = sm.role_id
       LEFT JOIN files f ON f.id = m.attachment_id
       WHERE m.channel_id = ?
       ORDER BY m.created_at ASC
       LIMIT 200`
    )
    .all(channel.server_id, channelId) as Record<string, unknown>[];

  res.json({ messages: rows.map(formatMessageRow) });
});

function getDmThreadId(userA: string, userB: string): string {
  return [userA, userB].sort().join('__');
}

app.get('/api/dm/threads', requireAuth, (req: AuthedRequest, res: Response) => {
  const userId = req.user!.id;
  // Return friends + anyone with existing DM messages
  const users = db
    .prepare(
      `SELECT DISTINCT u.id, u.username, u.display_name, u.avatar_url, u.custom_status, u.status_mode, u.public_key_jwk, u.is_system
       FROM users u
       WHERE u.id != ?
         AND (
           u.id IN (
             SELECT CASE WHEN requester_id = ? THEN addressee_id ELSE requester_id END
             FROM friendships WHERE (requester_id = ? OR addressee_id = ?) AND status = 'accepted'
           )
           OR u.id IN (
             SELECT sender_id FROM messages WHERE dm_thread_id LIKE ?
           )
           OR EXISTS (
             SELECT 1 FROM messages m WHERE m.dm_thread_id = (
               CASE WHEN u.id < ? THEN u.id || '__' || ? ELSE ? || '__' || u.id END
             )
           )
           OR u.is_system = 1
         )
       ORDER BY u.display_name ASC`
    )
    .all(userId, userId, userId, userId, `%${userId}%`, userId, userId, userId) as Record<string, unknown>[];

  const onlineIds = new Set(getOnlineUserIds());
  res.json({
    threads: users.map((u) => ({
      peerId: String(u.id),
      username: String(u.username),
      displayName: String(u.display_name),
      avatarUrl: u.avatar_url ? String(u.avatar_url) : null,
      customStatus: String(u.custom_status ?? ''),
      statusMode: String(u.status_mode ?? 'online'),
      isOnline: Boolean(u.is_system) || (onlineIds.has(String(u.id)) && String(u.status_mode) !== 'offline'),
      publicKeyJwk: String(u.public_key_jwk),
    })),
  });
});

app.get('/api/dm/:peerId/messages', requireAuth, (req: AuthedRequest, res: Response) => {
  const peerId = String(req.params.peerId);
  const peer = db.prepare('SELECT id, username, display_name, avatar_url, public_key_jwk FROM users WHERE id = ?').get(peerId) as
    | Record<string, unknown>
    | undefined;
  if (!peer) {
    res.status(404).json({ error: 'Kullanıcı bulunamadı.' });
    return;
  }

  const threadId = getDmThreadId(req.user!.id, peerId);
  const rows = db
    .prepare(
      `SELECT m.*, u.username as sender_username, u.display_name as sender_display_name, u.avatar_url as sender_avatar_url,
              NULL as role_color, NULL as role_name,
              f.original_name as attachment_name, f.mime_type as attachment_mime, f.size_bytes as attachment_size
       FROM messages m
       JOIN users u ON u.id = m.sender_id
       LEFT JOIN files f ON f.id = m.attachment_id
       WHERE m.dm_thread_id = ?
       ORDER BY m.created_at ASC
       LIMIT 200`
    )
    .all(threadId) as Record<string, unknown>[];

  res.json({
    threadId,
    peer: {
      id: String(peer.id),
      username: String(peer.username),
      displayName: String(peer.display_name),
      avatarUrl: peer.avatar_url ? String(peer.avatar_url) : null,
      publicKeyJwk: String(peer.public_key_jwk),
    },
    messages: rows.map(formatMessageRow),
  });
});

app.post('/api/messages', requireAuth, (req: AuthedRequest, res: Response) => {
  const user = req.user!;
  const { channelId, dmPeerId, ciphertext, iv, attachmentId } = req.body ?? {};

  if (typeof ciphertext !== 'string' || typeof iv !== 'string' || (!channelId && !dmPeerId)) {
    res.status(400).json({ error: 'Şifreli mesaj içeriği ve hedef kanal/kişi gereklidir.' });
    return;
  }

  const now = Date.now();
  const msgId = `msg_${crypto.randomUUID()}`;
  let serverId: string | null = null;
  let dmThreadId: string | null = null;

  if (typeof channelId === 'string' && channelId) {
    const channel = db.prepare('SELECT id, server_id FROM channels WHERE id = ?').get(channelId) as
      | { id: string; server_id: string }
      | undefined;
    if (!channel) {
      res.status(404).json({ error: 'Kanal bulunamadı.' });
      return;
    }
    const access = getMemberPermissions(channel.server_id, user.id);
    if (!access.isMember) {
      res.status(403).json({ error: 'Bu kanala mesaj gönderme yetkiniz yok.' });
      return;
    }
    if (access.isMuted) {
      res.status(403).json({ error: 'Bu sunucuda susturulduğunuz için mesaj gönderemezsiniz.' });
      return;
    }
    serverId = channel.server_id;
  } else if (typeof dmPeerId === 'string' && dmPeerId) {
    const peer = db.prepare('SELECT id FROM users WHERE id = ?').get(dmPeerId);
    if (!peer) {
      res.status(404).json({ error: 'Alıcı kullanıcı bulunamadı.' });
      return;
    }
    dmThreadId = getDmThreadId(user.id, dmPeerId);
  }

  const cleanAttachment = typeof attachmentId === 'string' && attachmentId ? attachmentId : null;

  db.prepare(
    `INSERT INTO messages (id, channel_id, dm_thread_id, sender_id, ciphertext, iv, is_encrypted, attachment_id, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`
  ).run(msgId, channelId || null, dmThreadId, user.id, ciphertext, iv, cleanAttachment, now);

  db.prepare(
    `INSERT INTO analytics_events (id, event_type, user_id, server_id, channel_id, bytes, duration_sec, created_at)
     VALUES (?, 'message_sent', ?, ?, ?, 0, 0, ?)`
  ).run(`ana_${crypto.randomUUID()}`, user.id, serverId, channelId || null, now);

  const row = db
    .prepare(
      `SELECT m.*, u.username as sender_username, u.display_name as sender_display_name, u.avatar_url as sender_avatar_url,
              r.color as role_color, r.name as role_name,
              f.original_name as attachment_name, f.mime_type as attachment_mime, f.size_bytes as attachment_size
       FROM messages m
       JOIN users u ON u.id = m.sender_id
       LEFT JOIN server_members sm ON sm.server_id = ? AND sm.user_id = m.sender_id
       LEFT JOIN roles r ON r.id = sm.role_id
       LEFT JOIN files f ON f.id = m.attachment_id
       WHERE m.id = ?`
    )
    .get(serverId ?? '', msgId) as Record<string, unknown>;

  const formatted = formatMessageRow(row);

  if (serverId) {
    broadcastServerMembers(serverId, { type: 'message:created', message: formatted });
  } else if (dmPeerId) {
    sendToUser(user.id, { type: 'message:created', message: formatted });
    sendToUser(dmPeerId, { type: 'message:created', message: formatted });
    createNotification(
      dmPeerId,
      'dm',
      `${user.displayName} yeni bir şifreli mesaj gönderdi`,
      'Direkt mesajınızı görüntülemek için tıklayın.',
      { view: 'dm', dmUserId: user.id }
    );
  }

  res.status(201).json({ message: formatted });
});

app.patch('/api/messages/:messageId', requireAuth, (req: AuthedRequest, res: Response) => {
  const messageId = String(req.params.messageId);
  const { ciphertext, iv } = req.body ?? {};
  if (typeof ciphertext !== 'string' || typeof iv !== 'string') {
    res.status(400).json({ error: 'Güncellenmiş şifreli içerik gerekli.' });
    return;
  }

  const msg = db.prepare('SELECT * FROM messages WHERE id = ?').get(messageId) as
    | Record<string, unknown>
    | undefined;
  if (!msg) {
    res.status(404).json({ error: 'Mesaj bulunamadı.' });
    return;
  }
  if (String(msg.sender_id) !== req.user!.id) {
    res.status(403).json({ error: 'Yalnızca kendi mesajlarınızı düzenleyebilirsiniz.' });
    return;
  }

  const now = Date.now();
  db.prepare('UPDATE messages SET ciphertext = ?, iv = ?, edited_at = ? WHERE id = ?').run(
    ciphertext,
    iv,
    now,
    messageId
  );

  const payload = {
    type: 'message:updated',
    messageId,
    channelId: msg.channel_id ? String(msg.channel_id) : null,
    dmThreadId: msg.dm_thread_id ? String(msg.dm_thread_id) : null,
    ciphertext,
    iv,
    editedAt: now,
  };

  if (msg.channel_id) {
    const ch = db.prepare('SELECT server_id FROM channels WHERE id = ?').get(msg.channel_id) as
      | { server_id: string }
      | undefined;
    if (ch) broadcastServerMembers(ch.server_id, payload);
  } else if (msg.dm_thread_id) {
    const parts = String(msg.dm_thread_id).split('__');
    for (const uid of parts) sendToUser(uid, payload);
  }

  res.json({ ok: true, editedAt: now });
});

app.delete('/api/messages/:messageId', requireAuth, (req: AuthedRequest, res: Response) => {
  const messageId = String(req.params.messageId);
  const msg = db.prepare('SELECT * FROM messages WHERE id = ?').get(messageId) as
    | Record<string, unknown>
    | undefined;
  if (!msg) {
    res.status(404).json({ error: 'Mesaj bulunamadı.' });
    return;
  }

  let canDelete = String(msg.sender_id) === req.user!.id;
  let serverId: string | null = null;
  if (msg.channel_id) {
    const ch = db.prepare('SELECT server_id FROM channels WHERE id = ?').get(msg.channel_id) as
      | { server_id: string }
      | undefined;
    if (ch) {
      serverId = ch.server_id;
      const access = getMemberPermissions(ch.server_id, req.user!.id);
      if (access.isMember && hasPerm(access.permissions, 'MANAGE_MESSAGES')) {
        canDelete = true;
      }
    }
  }

  if (!canDelete) {
    res.status(403).json({ error: 'Bu mesajı silme yetkiniz yok.' });
    return;
  }

  db.prepare('DELETE FROM messages WHERE id = ?').run(messageId);
  const payload = {
    type: 'message:deleted',
    messageId,
    channelId: msg.channel_id ? String(msg.channel_id) : null,
    dmThreadId: msg.dm_thread_id ? String(msg.dm_thread_id) : null,
  };

  if (serverId) {
    broadcastServerMembers(serverId, payload);
  } else if (msg.dm_thread_id) {
    const parts = String(msg.dm_thread_id).split('__');
    for (const uid of parts) sendToUser(uid, payload);
  }

  res.json({ ok: true });
});

// Friends System
app.get('/api/friends', requireAuth, (req: AuthedRequest, res: Response) => {
  const userId = req.user!.id;
  const rows = db
    .prepare(
      `SELECT f.id, f.requester_id, f.addressee_id, f.status, f.created_at,
              req_u.username as req_username, req_u.display_name as req_display_name, req_u.avatar_url as req_avatar,
              req_u.custom_status as req_status, req_u.status_mode as req_mode, req_u.public_key_jwk as req_pk, req_u.is_system as req_sys,
              add_u.username as add_username, add_u.display_name as add_display_name, add_u.avatar_url as add_avatar,
              add_u.custom_status as add_status, add_u.status_mode as add_mode, add_u.public_key_jwk as add_pk, add_u.is_system as add_sys
       FROM friendships f
       JOIN users req_u ON req_u.id = f.requester_id
       JOIN users add_u ON add_u.id = f.addressee_id
       WHERE (f.requester_id = ? OR f.addressee_id = ?) AND f.status != 'rejected'
       ORDER BY f.updated_at DESC`
    )
    .all(userId, userId) as Record<string, unknown>[];

  const onlineIds = new Set(getOnlineUserIds());

  const friends = [];
  const incoming = [];
  const outgoing = [];

  for (const r of rows) {
    const isRequester = String(r.requester_id) === userId;
    const peer = isRequester
      ? {
          id: String(r.addressee_id),
          username: String(r.add_username),
          displayName: String(r.add_display_name),
          avatarUrl: r.add_avatar ? String(r.add_avatar) : null,
          customStatus: String(r.add_status ?? ''),
          statusMode: String(r.add_mode ?? 'online'),
          publicKeyJwk: String(r.add_pk),
          isOnline: Boolean(r.add_sys) || (onlineIds.has(String(r.addressee_id)) && String(r.add_mode) !== 'offline'),
        }
      : {
          id: String(r.requester_id),
          username: String(r.req_username),
          displayName: String(r.req_display_name),
          avatarUrl: r.req_avatar ? String(r.req_avatar) : null,
          customStatus: String(r.req_status ?? ''),
          statusMode: String(r.req_mode ?? 'online'),
          publicKeyJwk: String(r.req_pk),
          isOnline: Boolean(r.req_sys) || (onlineIds.has(String(r.requester_id)) && String(r.req_mode) !== 'offline'),
        };

    const item = {
      friendshipId: String(r.id),
      status: String(r.status),
      createdAt: Number(r.created_at),
      peer,
    };

    if (r.status === 'accepted') {
      friends.push(item);
    } else if (isRequester) {
      outgoing.push(item);
    } else {
      incoming.push(item);
    }
  }

  // Also return suggested users to easily add as friends
  const suggestedRows = db
    .prepare(
      `SELECT id, username, display_name, avatar_url, custom_status
       FROM users
       WHERE id != ?
         AND id NOT IN (
           SELECT CASE WHEN requester_id = ? THEN addressee_id ELSE requester_id END
           FROM friendships WHERE (requester_id = ? OR addressee_id = ?) AND status != 'rejected'
         )
       LIMIT 12`
    )
    .all(userId, userId, userId, userId) as Record<string, unknown>[];

  res.json({
    friends,
    incoming,
    outgoing,
    suggestions: suggestedRows.map((s) => ({
      id: String(s.id),
      username: String(s.username),
      displayName: String(s.display_name),
      avatarUrl: s.avatar_url ? String(s.avatar_url) : null,
      customStatus: String(s.custom_status ?? ''),
    })),
  });
});

app.post('/api/friends/request', requireAuth, (req: AuthedRequest, res: Response) => {
  const user = req.user!;
  const { username } = req.body ?? {};
  if (typeof username !== 'string' || !username.trim()) {
    res.status(400).json({ error: 'Kullanıcı adı girin.' });
    return;
  }

  const target = db
    .prepare('SELECT id, username, display_name, is_system FROM users WHERE LOWER(username) = ?')
    .get(username.trim().toLowerCase()) as
    | { id: string; username: string; display_name: string; is_system: number }
    | undefined;

  if (!target) {
    res.status(404).json({ error: 'Bu kullanıcı adına sahip biri bulunamadı.' });
    return;
  }
  if (target.id === user.id) {
    res.status(400).json({ error: 'Kendinize arkadaşlık isteği gönderemezsiniz.' });
    return;
  }

  const existing = db
    .prepare(
      `SELECT id, status FROM friendships
       WHERE (requester_id = ? AND addressee_id = ?) OR (requester_id = ? AND addressee_id = ?)`
    )
    .get(user.id, target.id, target.id, user.id) as { id: string; status: string } | undefined;

  if (existing && existing.status === 'accepted') {
    res.status(409).json({ error: 'Bu kullanıcıyla zaten arkadaşsınız.' });
    return;
  }
  if (existing && existing.status === 'pending') {
    res.status(409).json({ error: 'Zaten bekleyen bir arkadaşlık isteği var.' });
    return;
  }

  const now = Date.now();
  const fid = existing?.id || `frn_${crypto.randomUUID()}`;
  const finalStatus = target.is_system === 1 ? 'accepted' : 'pending';

  if (existing) {
    db.prepare(
      'UPDATE friendships SET requester_id = ?, addressee_id = ?, status = ?, updated_at = ? WHERE id = ?'
    ).run(user.id, target.id, finalStatus, now, fid);
  } else {
    db.prepare(
      `INSERT INTO friendships (id, requester_id, addressee_id, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(fid, user.id, target.id, finalStatus, now, now);
  }

  if (finalStatus === 'pending') {
    createNotification(
      target.id,
      'friend_request',
      'Yeni Arkadaşlık İsteği',
      `${user.displayName} (@${user.username}) size arkadaşlık isteği gönderdi.`,
      { view: 'friends' }
    );
  }

  sendToUser(user.id, { type: 'friends:updated' });
  sendToUser(target.id, { type: 'friends:updated' });
  res.status(201).json({ friendshipId: fid, status: finalStatus });
});

app.post('/api/friends/:friendshipId/respond', requireAuth, (req: AuthedRequest, res: Response) => {
  const friendshipId = String(req.params.friendshipId);
  const { action } = req.body ?? {};
  if (action !== 'accept' && action !== 'reject') {
    res.status(400).json({ error: 'Geçersiz işlem.' });
    return;
  }

  const row = db.prepare('SELECT * FROM friendships WHERE id = ?').get(friendshipId) as
    | Record<string, unknown>
    | undefined;
  if (!row || String(row.addressee_id) !== req.user!.id) {
    res.status(404).json({ error: 'Arkadaşlık isteği bulunamadı.' });
    return;
  }

  const nextStatus = action === 'accept' ? 'accepted' : 'rejected';
  db.prepare('UPDATE friendships SET status = ?, updated_at = ? WHERE id = ?').run(
    nextStatus,
    Date.now(),
    friendshipId
  );

  const requesterId = String(row.requester_id);
  if (action === 'accept') {
    createNotification(
      requesterId,
      'friend_accepted',
      'Arkadaşlık İsteği Kabul Edildi',
      `${req.user!.displayName} arkadaşlık isteğinizi kabul etti.`,
      { view: 'friends' }
    );
  }

  sendToUser(req.user!.id, { type: 'friends:updated' });
  sendToUser(requesterId, { type: 'friends:updated' });
  res.json({ ok: true, status: nextStatus });
});

app.delete('/api/friends/:friendshipId', requireAuth, (req: AuthedRequest, res: Response) => {
  const friendshipId = String(req.params.friendshipId);
  const row = db.prepare('SELECT * FROM friendships WHERE id = ?').get(friendshipId) as
    | Record<string, unknown>
    | undefined;
  if (!row || (String(row.requester_id) !== req.user!.id && String(row.addressee_id) !== req.user!.id)) {
    res.status(404).json({ error: 'Arkadaşlık kaydı bulunamadı.' });
    return;
  }

  db.prepare('DELETE FROM friendships WHERE id = ?').run(friendshipId);
  sendToUser(String(row.requester_id), { type: 'friends:updated' });
  sendToUser(String(row.addressee_id), { type: 'friends:updated' });
  res.json({ ok: true });
});

// Notifications
app.get('/api/notifications', requireAuth, (req: AuthedRequest, res: Response) => {
  const rows = db
    .prepare(
      'SELECT id, type, title, body, link_target, is_read, created_at FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 50'
    )
    .all(req.user!.id) as Record<string, unknown>[];

  res.json({
    notifications: rows.map((n) => {
      let target = {};
      try {
        target = JSON.parse(String(n.link_target || '{}'));
      } catch {
        target = {};
      }
      return {
        id: String(n.id),
        type: String(n.type),
        title: String(n.title),
        body: String(n.body),
        linkTarget: target,
        isRead: Boolean(n.is_read),
        createdAt: Number(n.created_at),
      };
    }),
  });
});

app.post('/api/notifications/read-all', requireAuth, (req: AuthedRequest, res: Response) => {
  db.prepare('UPDATE notifications SET is_read = 1 WHERE user_id = ?').run(req.user!.id);
  res.json({ ok: true });
});

app.patch('/api/notifications/:id/read', requireAuth, (req: AuthedRequest, res: Response) => {
  db.prepare('UPDATE notifications SET is_read = 1 WHERE id = ? AND user_id = ?').run(
    req.params.id,
    req.user!.id
  );
  res.json({ ok: true });
});

app.delete('/api/notifications', requireAuth, (req: AuthedRequest, res: Response) => {
  db.prepare('DELETE FROM notifications WHERE user_id = ?').run(req.user!.id);
  res.json({ ok: true });
});

// Comprehensive Analytics Endpoint
app.get('/api/analytics', requireAuth, (req: AuthedRequest, res: Response) => {
  const daysParam = Number(req.query.days) === 30 ? 30 : 7;
  const now = Date.now();
  const dayMs = 86_400_000;
  const startTs = now - daysParam * dayMs;

  const totals = db
    .prepare(
      `SELECT
         SUM(CASE WHEN event_type = 'message_sent' THEN 1 ELSE 0 END) as messages,
         SUM(CASE WHEN event_type = 'file_uploaded' THEN 1 ELSE 0 END) as files,
         COALESCE(SUM(CASE WHEN event_type = 'file_uploaded' THEN bytes ELSE 0 END), 0) as file_bytes,
         COALESCE(SUM(CASE WHEN event_type IN ('voice_joined', 'voice_call') THEN duration_sec ELSE 0 END), 0) as voice_sec,
         SUM(CASE WHEN event_type = 'mod_action' THEN 1 ELSE 0 END) as mod_actions,
         COUNT(DISTINCT user_id) as active_users
       FROM analytics_events
       WHERE created_at >= ?`
    )
    .get(startTs) as Record<string, number>;

  const totalUsersRow = db.prepare('SELECT COUNT(*) as cnt FROM users').get() as { cnt: number };
  const totalServersRow = db.prepare('SELECT COUNT(*) as cnt FROM servers').get() as { cnt: number };
  const onlineNow = Math.max(getOnlineUserIds().length, 1);

  const rawEvents = db
    .prepare(
      `SELECT event_type, user_id, server_id, channel_id, bytes, duration_sec, created_at
       FROM analytics_events
       WHERE created_at >= ?`
    )
    .all(startTs) as {
    event_type: string;
    user_id: string;
    server_id: string | null;
    channel_id: string | null;
    bytes: number;
    duration_sec: number;
    created_at: number;
  }[];

  // Build daily series
  const dailyMap = new Map<
    string,
    { date: string; label: string; messages: number; files: number; voiceMinutes: number; users: Set<string> }
  >();

  for (let i = daysParam - 1; i >= 0; i--) {
    const d = new Date(now - i * dayMs);
    const iso = d.toISOString().slice(0, 10);
    const label = d.toLocaleDateString('tr-TR', { day: '2-digit', month: 'short' });
    dailyMap.set(iso, { date: iso, label, messages: 0, files: 0, voiceMinutes: 0, users: new Set() });
  }

  const hourlyBuckets = Array.from({ length: 24 }, (_, hour) => ({
    hour: `${String(hour).padStart(2, '0')}:00`,
    count: 0,
  }));

  for (const ev of rawEvents) {
    const d = new Date(ev.created_at);
    const iso = d.toISOString().slice(0, 10);
    const bucket = dailyMap.get(iso);
    if (bucket) {
      bucket.users.add(ev.user_id);
      if (ev.event_type === 'message_sent') bucket.messages += 1;
      if (ev.event_type === 'file_uploaded') bucket.files += 1;
      if (ev.event_type === 'voice_joined' || ev.event_type === 'voice_call') {
        bucket.voiceMinutes += Math.round(ev.duration_sec / 60);
      }
    }
    hourlyBuckets[d.getHours()].count += 1;
  }

  const dailySeries = Array.from(dailyMap.values()).map((d) => ({
    date: d.date,
    label: d.label,
    messages: d.messages,
    files: d.files,
    voiceMinutes: d.voiceMinutes,
    activeUsers: d.users.size,
  }));

  const channelBreakdown = (
    db
      .prepare(
        `SELECT c.id, c.name, s.name as server_name,
                SUM(CASE WHEN ae.event_type = 'message_sent' THEN 1 ELSE 0 END) as messages,
                SUM(CASE WHEN ae.event_type = 'file_uploaded' THEN 1 ELSE 0 END) as files,
                ROUND(COALESCE(SUM(ae.duration_sec), 0) / 60.0) as voice_minutes
         FROM analytics_events ae
         JOIN channels c ON c.id = ae.channel_id
         JOIN servers s ON s.id = c.server_id
         WHERE ae.created_at >= ?
         GROUP BY c.id
         ORDER BY (messages + files * 2 + voice_minutes) DESC
         LIMIT 8`
      )
      .all(startTs) as Record<string, unknown>[]
  ).map((r) => ({
    channelId: String(r.id),
    channelName: String(r.name),
    serverName: String(r.server_name),
    messages: Number(r.messages),
    files: Number(r.files),
    voiceMinutes: Number(r.voice_minutes),
  }));

  const topContributors = (
    db
      .prepare(
        `SELECT u.id, u.username, u.display_name, u.avatar_url,
                SUM(CASE WHEN ae.event_type = 'message_sent' THEN 1 ELSE 0 END) as messages,
                SUM(CASE WHEN ae.event_type = 'file_uploaded' THEN 1 ELSE 0 END) as files,
                COALESCE(SUM(CASE WHEN ae.event_type = 'file_uploaded' THEN ae.bytes ELSE 0 END), 0) as bytes,
                ROUND(COALESCE(SUM(CASE WHEN ae.event_type IN ('voice_joined', 'voice_call') THEN ae.duration_sec ELSE 0 END), 0) / 60.0) as voice_minutes
         FROM analytics_events ae
         JOIN users u ON u.id = ae.user_id
         WHERE ae.created_at >= ?
         GROUP BY u.id
         ORDER BY messages DESC, voice_minutes DESC
         LIMIT 10`
      )
      .all(startTs) as Record<string, unknown>[]
  ).map((r) => ({
    userId: String(r.id),
    username: String(r.username),
    displayName: String(r.display_name),
    avatarUrl: r.avatar_url ? String(r.avatar_url) : null,
    messages: Number(r.messages),
    files: Number(r.files),
    bytes: Number(r.bytes),
    voiceMinutes: Number(r.voice_minutes),
  }));

  res.json({
    rangeDays: daysParam,
    summary: {
      totalMessages: Number(totals.messages ?? 0),
      totalFiles: Number(totals.files ?? 0),
      totalFileBytes: Number(totals.file_bytes ?? 0),
      totalVoiceMinutes: Math.round(Number(totals.voice_sec ?? 0) / 60),
      totalModActions: Number(totals.mod_actions ?? 0),
      activeUsers: Number(totals.active_users ?? 0),
      totalRegisteredUsers: totalUsersRow.cnt,
      totalServers: totalServersRow.cnt,
      onlineNow,
    },
    dailySeries,
    hourlyActivity: hourlyBuckets,
    channelBreakdown,
    topContributors,
  });
});

// HTTP + WebSocket Server
const server = http.createServer(app);
const wss = new WebSocketServer({ noServer: true });

server.on('upgrade', (request, socket, head) => {
  const url = new URL(request.url || '/', 'http://localhost');
  if (url.pathname === '/ws') {
    wss.handleUpgrade(request, socket, head, (ws) => {
      wss.emit('connection', ws, request);
    });
  } else {
    socket.destroy();
  }
});

wss.on('connection', (ws: WebSocket) => {
  let authedUser: AuthedUser | null = null;
  let currentVoiceChannelId: string | null = null;
  let voiceJoinedAt = 0;

  function leaveCurrentVoice() {
    if (!currentVoiceChannelId || !authedUser) return;
    const map = voiceChannels.get(currentVoiceChannelId);
    if (map) {
      map.delete(authedUser.id);
      if (map.size === 0) voiceChannels.delete(currentVoiceChannelId);
    }
    if (voiceJoinedAt > 0) {
      const durationSec = Math.max(15, Math.round((Date.now() - voiceJoinedAt) / 1000));
      const ch = db.prepare('SELECT server_id FROM channels WHERE id = ?').get(currentVoiceChannelId) as
        | { server_id: string }
        | undefined;
      db.prepare(
        `INSERT INTO analytics_events (id, event_type, user_id, server_id, channel_id, duration_sec, created_at)
         VALUES (?, 'voice_joined', ?, ?, ?, ?, ?)`
      ).run(`ana_${crypto.randomUUID()}`, authedUser.id, ch?.server_id ?? null, currentVoiceChannelId, durationSec, Date.now());
    }
    const leftChannel = currentVoiceChannelId;
    currentVoiceChannelId = null;
    voiceJoinedAt = 0;
    broadcastAll({
      type: 'voice:participants',
      channelId: leftChannel,
      participants: Array.from(voiceChannels.get(leftChannel)?.values() ?? []),
    });
  }

  ws.on('message', (raw) => {
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(raw.toString()) as Record<string, unknown>;
    } catch {
      return;
    }

    if (msg.type === 'auth') {
      const token = typeof msg.token === 'string' ? msg.token : null;
      const user = getUserByToken(token);
      if (!user) {
        ws.send(JSON.stringify({ type: 'auth:error' }));
        ws.close();
        return;
      }
      authedUser = user;
      if (!userSockets.has(user.id)) userSockets.set(user.id, new Set());
      userSockets.get(user.id)!.add(ws);

      ws.send(
        JSON.stringify({
          type: 'auth:ok',
          onlineUserIds: getOnlineUserIds(),
          voiceState: getAllVoiceStateSnapshot(),
        })
      );
      broadcastAll({ type: 'presence:update', onlineUserIds: getOnlineUserIds() });
      return;
    }

    if (!authedUser) return;

    if (msg.type === 'typing:start') {
      const payload = {
        type: 'typing:indicator',
        channelId: typeof msg.channelId === 'string' ? msg.channelId : null,
        dmPeerId: typeof msg.dmPeerId === 'string' ? msg.dmPeerId : null,
        userId: authedUser.id,
        displayName: authedUser.displayName,
      };
      if (payload.dmPeerId) {
        sendToUser(payload.dmPeerId, payload);
      } else if (payload.channelId) {
        const ch = db.prepare('SELECT server_id FROM channels WHERE id = ?').get(payload.channelId) as
          | { server_id: string }
          | undefined;
        if (ch) broadcastServerMembers(ch.server_id, payload);
      }
      return;
    }

    if (msg.type === 'voice:join') {
      const channelId = typeof msg.channelId === 'string' ? msg.channelId : null;
      if (!channelId) return;
      const ch = db.prepare('SELECT server_id, type FROM channels WHERE id = ?').get(channelId) as
        | { server_id: string; type: string }
        | undefined;
      if (!ch || ch.type !== 'voice') return;
      const access = getMemberPermissions(ch.server_id, authedUser.id);
      if (!access.isMember) return;

      if (currentVoiceChannelId && currentVoiceChannelId !== channelId) {
        leaveCurrentVoice();
      }
      currentVoiceChannelId = channelId;
      voiceJoinedAt = Date.now();
      if (!voiceChannels.has(channelId)) voiceChannels.set(channelId, new Map());
      voiceChannels.get(channelId)!.set(authedUser.id, {
        userId: authedUser.id,
        username: authedUser.username,
        displayName: authedUser.displayName,
        avatarUrl: authedUser.avatarUrl,
        muted: Boolean(msg.muted) || access.isMuted,
        deafened: Boolean(msg.deafened),
        speaking: false,
      });

      const participants = Array.from(voiceChannels.get(channelId)!.values());
      broadcastAll({ type: 'voice:participants', channelId, participants });
      return;
    }

    if (msg.type === 'voice:leave') {
      leaveCurrentVoice();
      return;
    }

    if (msg.type === 'voice:state' && currentVoiceChannelId) {
      const map = voiceChannels.get(currentVoiceChannelId);
      const entry = map?.get(authedUser.id);
      if (entry) {
        entry.muted = Boolean(msg.muted);
        entry.deafened = Boolean(msg.deafened);
        entry.speaking = Boolean(msg.speaking) && !entry.muted;
        broadcastAll({
          type: 'voice:participants',
          channelId: currentVoiceChannelId,
          participants: Array.from(map!.values()),
        });
      }
      return;
    }

    // WebRTC 1-on-1 Direct Call & Voice Channel Signaling
    if (
      msg.type === 'call:invite' ||
      msg.type === 'call:accept' ||
      msg.type === 'call:reject' ||
      msg.type === 'call:end' ||
      msg.type === 'rtc:offer' ||
      msg.type === 'rtc:answer' ||
      msg.type === 'rtc:ice-candidate'
    ) {
      const targetUserId = typeof msg.targetUserId === 'string' ? msg.targetUserId : null;
      if (!targetUserId) return;

      if (msg.type === 'call:invite') {
        createNotification(
          targetUserId,
          'voice_call',
          'Gelen Sesli Arama',
          `${authedUser.displayName} sizi sesli arıyor.`,
          { view: 'dm', dmUserId: authedUser.id }
        );
      }

      if (msg.type === 'call:end' && typeof msg.durationSec === 'number' && msg.durationSec > 0) {
        db.prepare(
          `INSERT INTO analytics_events (id, event_type, user_id, duration_sec, created_at)
           VALUES (?, 'voice_call', ?, ?, ?)`
        ).run(`ana_${crypto.randomUUID()}`, authedUser.id, Math.round(msg.durationSec), Date.now());
      }

      sendToUser(targetUserId, {
        ...msg,
        fromUserId: authedUser.id,
        fromDisplayName: authedUser.displayName,
        fromAvatarUrl: authedUser.avatarUrl,
      });
    }
  });

  ws.on('close', () => {
    leaveCurrentVoice();
    if (authedUser) {
      const set = userSockets.get(authedUser.id);
      if (set) {
        set.delete(ws);
        if (set.size === 0) userSockets.delete(authedUser.id);
      }
      broadcastAll({ type: 'presence:update', onlineUserIds: getOnlineUserIds() });
    }
  });
});

async function startServer() {
  await initDatabase();
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const PORT = 3000;
  server.listen(PORT, '0.0.0.0', () => {
    console.log(`TRDiscord server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
