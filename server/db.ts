import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import initSqlJs from 'sql.js';
import type { Database as SqlJsDatabase, SqlValue } from 'sql.js';

const DATA_DIR = path.resolve(process.cwd(), 'data');
export const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');
const DB_FILE = path.join(DATA_DIR, 'trdiscord.sqlite');

if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}
if (!fs.existsSync(UPLOADS_DIR)) {
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
}

let rawDb: SqlJsDatabase | null = null;

function persistDb(): void {
  if (!rawDb) return;
  const data = rawDb.export();
  const tmp = `${DB_FILE}.tmp`;
  fs.writeFileSync(tmp, Buffer.from(data));
  fs.renameSync(tmp, DB_FILE);
}

function normalizeParams(params: unknown[]): SqlValue[] {
  return params.map((p) => {
    if (p === undefined || p === null) return null;
    if (typeof p === 'boolean') return p ? 1 : 0;
    if (typeof p === 'number' || typeof p === 'string' || p instanceof Uint8Array) return p;
    return String(p);
  });
}

function getRawDb(): SqlJsDatabase {
  if (!rawDb) {
    throw new Error('Veritabanı henüz başlatılmadı.');
  }
  return rawDb;
}

export const db = {
  exec(sql: string): void {
    getRawDb().exec(sql);
    persistDb();
  },
  prepare(sql: string) {
    return {
      get(...params: unknown[]): Record<string, unknown> | undefined {
        const database = getRawDb();
        const stmt = database.prepare(sql);
        try {
          if (params.length > 0) {
            stmt.bind(normalizeParams(params));
          }
          if (stmt.step()) {
            return stmt.getAsObject() as Record<string, unknown>;
          }
          return undefined;
        } finally {
          stmt.free();
        }
      },
      all(...params: unknown[]): Record<string, unknown>[] {
        const database = getRawDb();
        const stmt = database.prepare(sql);
        const rows: Record<string, unknown>[] = [];
        try {
          if (params.length > 0) {
            stmt.bind(normalizeParams(params));
          }
          while (stmt.step()) {
            rows.push(stmt.getAsObject() as Record<string, unknown>);
          }
          return rows;
        } finally {
          stmt.free();
        }
      },
      run(...params: unknown[]): { changes: number } {
        const database = getRawDb();
        database.run(sql, normalizeParams(params));
        const changes = database.getRowsModified();
        persistDb();
        return { changes };
      },
    };
  },
};

export async function initDatabase(): Promise<void> {
  if (rawDb) return;
  const SQL = await initSqlJs();
  if (fs.existsSync(DB_FILE)) {
    const fileBuf = fs.readFileSync(DB_FILE);
    rawDb = new SQL.Database(fileBuf);
  } else {
    rawDb = new SQL.Database();
  }
  rawDb.run('PRAGMA foreign_keys = ON;');

  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      username TEXT UNIQUE NOT NULL,
      display_name TEXT NOT NULL,
      email TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      avatar_url TEXT,
      bio TEXT DEFAULT '',
      custom_status TEXT DEFAULT '',
      status_mode TEXT DEFAULT 'online',
      theme TEXT DEFAULT 'dark',
      public_key_jwk TEXT NOT NULL,
      encrypted_private_key TEXT DEFAULT '',
      is_system INTEGER DEFAULT 0,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS servers (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT DEFAULT '',
      icon_url TEXT,
      owner_id TEXT NOT NULL,
      invite_code TEXT UNIQUE NOT NULL,
      is_public INTEGER DEFAULT 1,
      created_at INTEGER NOT NULL,
      FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS roles (
      id TEXT PRIMARY KEY,
      server_id TEXT NOT NULL,
      name TEXT NOT NULL,
      color TEXT NOT NULL DEFAULT '#6366F1',
      position INTEGER NOT NULL DEFAULT 0,
      permissions TEXT NOT NULL DEFAULT '[]',
      is_default INTEGER DEFAULT 0,
      FOREIGN KEY (server_id) REFERENCES servers(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS server_members (
      server_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      role_id TEXT NOT NULL,
      is_muted INTEGER DEFAULT 0,
      joined_at INTEGER NOT NULL,
      PRIMARY KEY (server_id, user_id),
      FOREIGN KEY (server_id) REFERENCES servers(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (role_id) REFERENCES roles(id)
    );

    CREATE TABLE IF NOT EXISTS server_bans (
      server_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      banned_by TEXT NOT NULL,
      reason TEXT DEFAULT '',
      created_at INTEGER NOT NULL,
      PRIMARY KEY (server_id, user_id),
      FOREIGN KEY (server_id) REFERENCES servers(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS channels (
      id TEXT PRIMARY KEY,
      server_id TEXT NOT NULL,
      name TEXT NOT NULL,
      type TEXT NOT NULL CHECK(type IN ('text', 'voice')),
      topic TEXT DEFAULT '',
      position INTEGER NOT NULL DEFAULT 0,
      e2ee_key_b64 TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      FOREIGN KEY (server_id) REFERENCES servers(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS files (
      id TEXT PRIMARY KEY,
      uploader_id TEXT NOT NULL,
      original_name TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      storage_name TEXT NOT NULL,
      is_avatar INTEGER DEFAULT 0,
      created_at INTEGER NOT NULL,
      FOREIGN KEY (uploader_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS messages (
      id TEXT PRIMARY KEY,
      channel_id TEXT,
      dm_thread_id TEXT,
      sender_id TEXT NOT NULL,
      ciphertext TEXT NOT NULL,
      iv TEXT NOT NULL,
      is_encrypted INTEGER DEFAULT 1,
      attachment_id TEXT,
      edited_at INTEGER,
      created_at INTEGER NOT NULL,
      FOREIGN KEY (channel_id) REFERENCES channels(id) ON DELETE CASCADE,
      FOREIGN KEY (sender_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (attachment_id) REFERENCES files(id) ON DELETE SET NULL
    );

    CREATE INDEX IF NOT EXISTS idx_messages_channel ON messages(channel_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_messages_dm ON messages(dm_thread_id, created_at);

    CREATE TABLE IF NOT EXISTS friendships (
      id TEXT PRIMARY KEY,
      requester_id TEXT NOT NULL,
      addressee_id TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('pending', 'accepted', 'rejected')),
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      UNIQUE(requester_id, addressee_id),
      FOREIGN KEY (requester_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (addressee_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      type TEXT NOT NULL,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      link_target TEXT DEFAULT '{}',
      is_read INTEGER DEFAULT 0,
      created_at INTEGER NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY,
      server_id TEXT NOT NULL,
      actor_id TEXT NOT NULL,
      target_user_id TEXT,
      action TEXT NOT NULL,
      details TEXT DEFAULT '',
      created_at INTEGER NOT NULL,
      FOREIGN KEY (server_id) REFERENCES servers(id) ON DELETE CASCADE,
      FOREIGN KEY (actor_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS analytics_events (
      id TEXT PRIMARY KEY,
      event_type TEXT NOT NULL,
      user_id TEXT NOT NULL,
      server_id TEXT,
      channel_id TEXT,
      bytes INTEGER DEFAULT 0,
      duration_sec INTEGER DEFAULT 0,
      created_at INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_analytics_created ON analytics_events(created_at);
  `);

  seedInitialData();
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split(':');
  if (parts.length !== 2) return false;
  const [salt, originalHash] = parts;
  const derived = crypto.scryptSync(password, salt, 64);
  const originalBuf = Buffer.from(originalHash, 'hex');
  if (derived.length !== originalBuf.length) return false;
  return crypto.timingSafeEqual(derived, originalBuf);
}

export function encryptWithAesGcm(plaintext: string, keyB64: string): { ciphertext: string; iv: string } {
  const key = Buffer.from(keyB64, 'base64');
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  const combined = Buffer.concat([encrypted, authTag]);
  return {
    ciphertext: combined.toString('base64'),
    iv: iv.toString('base64'),
  };
}

export function generateEcdhPublicJwk(): string {
  const { publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  return JSON.stringify(publicKey.export({ format: 'jwk' }));
}

export const ALL_PERMISSIONS = [
  'ADMINISTRATOR',
  'MANAGE_CHANNELS',
  'MANAGE_ROLES',
  'MANAGE_MESSAGES',
  'KICK_MEMBERS',
  'BAN_MEMBERS',
  'MUTE_MEMBERS',
  'SEND_MESSAGES',
] as const;

export function seedInitialData(): void {
  const countRow = db.prepare('SELECT COUNT(*) as cnt FROM servers').get() as { cnt: number } | undefined;
  if (countRow && Number(countRow.cnt) > 0) return;

  const now = Date.now();
  const day = 86_400_000;

  const ardaId = 'usr_arda_dev';
  const defneId = 'usr_defne_ui';
  const keremId = 'usr_kerem_ops';

  const insertUser = db.prepare(`
    INSERT INTO users (id, username, display_name, email, password_hash, avatar_url, bio, custom_status, status_mode, theme, public_key_jwk, is_system, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'dark', ?, 1, ?)
  `);

  insertUser.run(
    ardaId,
    'arda_dev',
    'Arda Yılmaz',
    'arda@trdiscord.local',
    hashPassword(crypto.randomBytes(24).toString('hex')),
    '/src/assets/images/avatar_community_mod_1796238928718.jpg',
    'Sistem mimarı & açık kaynak geliştirici. Güvenli iletişim protokolleri üzerine çalışıyor.',
    'Mimari incelemede',
    'online',
    generateEcdhPublicJwk(),
    now - 10 * day
  );

  insertUser.run(
    defneId,
    'defne_ui',
    'Defne Kaya',
    'defne@trdiscord.local',
    hashPassword(crypto.randomBytes(24).toString('hex')),
    '/src/assets/images/avatar_community_designer_1796238925899.jpg',
    'Ürün tasarımcısı & tipografi meraklısı. Tasarım sistemleri ve erişilebilirlik.',
    'Figma prototipleri hazırlıyor',
    'online',
    generateEcdhPublicJwk(),
    now - 9 * day
  );

  insertUser.run(
    keremId,
    'kerem_ops',
    'Kerem Demir',
    'kerem@trdiscord.local',
    hashPassword(crypto.randomBytes(24).toString('hex')),
    null,
    'Ses mühendisi ve topluluk moderatörü.',
    'Ses kanalında yayında',
    'idle',
    generateEcdhPublicJwk(),
    now - 8 * day
  );

  const srvTech = 'srv_yazilim_tr';
  const srvGame = 'srv_strateji_tr';
  const srvMusic = 'srv_akustik_tr';

  const insertServer = db.prepare(`
    INSERT INTO servers (id, name, description, icon_url, owner_id, invite_code, is_public, created_at)
    VALUES (?, ?, ?, ?, ?, ?, 1, ?)
  `);

  insertServer.run(
    srvTech,
    'TR Yazılım & Mimari',
    'Türkiye yazılım geliştirici, sistem mimarisi ve açık kaynak topluluğu.',
    '/src/assets/images/server_tech_emblem_1796238924279.jpg',
    ardaId,
    'TRYAZILIM',
    now - 10 * day
  );

  insertServer.run(
    srvGame,
    'Strateji & E-Spor',
    'Rekabetçi takım koordinasyonu, turnuva analizleri ve sesli lobi.',
    '/src/assets/images/server_gaming_emblem_1796238924046.jpg',
    keremId,
    'TRSTRATEJI',
    now - 8 * day
  );

  insertServer.run(
    srvMusic,
    'Akustik Stüdyo',
    'Müzik prodüksiyon, miksaj teknikleri ve canlı dinleti odaları.',
    '/src/assets/images/server_music_emblem_1796238924945.jpg',
    defneId,
    'TRAKUSTIK',
    now - 6 * day
  );

  const insertRole = db.prepare(`
    INSERT INTO roles (id, server_id, name, color, position, permissions, is_default)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);

  const insertMember = db.prepare(`
    INSERT INTO server_members (server_id, user_id, role_id, is_muted, joined_at)
    VALUES (?, ?, ?, 0, ?)
  `);

  const insertChannel = db.prepare(`
    INSERT INTO channels (id, server_id, name, type, topic, position, e2ee_key_b64, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const insertMsg = db.prepare(`
    INSERT INTO messages (id, channel_id, sender_id, ciphertext, iv, is_encrypted, created_at)
    VALUES (?, ?, ?, ?, ?, 1, ?)
  `);

  const serverSeeds = [
    {
      id: srvTech,
      roles: [
        { id: 'rol_tech_admin', name: 'Kurucu', color: '#F59E0B', pos: 100, perms: ALL_PERMISSIONS, def: 0 },
        { id: 'rol_tech_mod', name: 'Moderatör', color: '#10B981', pos: 50, perms: ['MANAGE_CHANNELS', 'MANAGE_MESSAGES', 'KICK_MEMBERS', 'MUTE_MEMBERS', 'SEND_MESSAGES'], def: 0 },
        { id: 'rol_tech_member', name: 'Geliştirici', color: '#6366F1', pos: 10, perms: ['SEND_MESSAGES'], def: 1 },
      ],
      members: [
        { uid: ardaId, rid: 'rol_tech_admin' },
        { uid: defneId, rid: 'rol_tech_mod' },
        { uid: keremId, rid: 'rol_tech_member' },
      ],
      channels: [
        { id: 'chn_tech_genel', name: 'genel-sohbet', type: 'text', topic: 'Topluluk duyuruları ve günlük teknoloji sohbetleri (Uçtan uca şifreli)', pos: 0 },
        { id: 'chn_tech_kod', name: 'kod-inceleme', type: 'text', topic: 'Mimari tartışmalar, Pull Request incelemeleri ve dosya paylaşımı', pos: 1 },
        { id: 'chn_tech_duyuru', name: 'duyurular', type: 'text', topic: 'Resmi sürüm notları ve topluluk etkinlikleri', pos: 2 },
        { id: 'chn_tech_ses1', name: 'Kodlama Lobisi', type: 'voice', topic: 'Eşli programlama ve sesli tartışma odası', pos: 3 },
        { id: 'chn_tech_ses2', name: 'Mimari Toplantı', type: 'voice', topic: 'Haftalık teknik değerlendirme odası', pos: 4 },
      ],
      messages: [
        { chn: 'chn_tech_genel', uid: ardaId, text: 'TRDiscord topluluğuna hoş geldiniz! Bu kanaldaki tüm mesajlar tarayıcınızda AES-256-GCM ile uçtan uca şifrelenmektedir.', age: 3600_000 * 5 },
        { chn: 'chn_tech_genel', uid: defneId, text: 'Selamlar! Karanlık ve aydınlık tema geçişini ayarlar menüsünden deneyebilirsiniz, arayüz mobil cihazlarda da tam uyumlu çalışıyor.', age: 3600_000 * 3 },
        { chn: 'chn_tech_genel', uid: keremId, text: 'Sesli kanallar WebRTC altyapısıyla doğrudan bağlantı kuruyor. Sağdaki üye listesinden veya üst araç çubuğundan analiz panelini de inceleyebilirsiniz.', age: 3600_000 },
        { chn: 'chn_tech_kod', uid: ardaId, text: 'Büyük boyutlu tasarım dosyaları veya kaynak kod arşivlerini doğrudan sürükleyip bırakarak sınırsız kapasiteyle paylaşabilirsiniz.', age: 1800_000 },
      ],
    },
    {
      id: srvGame,
      roles: [
        { id: 'rol_game_admin', name: 'Kaptan', color: '#EF4444', pos: 100, perms: ALL_PERMISSIONS, def: 0 },
        { id: 'rol_game_mod', name: 'Hakem', color: '#10B981', pos: 50, perms: ['MANAGE_MESSAGES', 'KICK_MEMBERS', 'MUTE_MEMBERS', 'SEND_MESSAGES'], def: 0 },
        { id: 'rol_game_member', name: 'Oyuncu', color: '#64748B', pos: 10, perms: ['SEND_MESSAGES'], def: 1 },
      ],
      members: [
        { uid: keremId, rid: 'rol_game_admin' },
        { uid: ardaId, rid: 'rol_game_mod' },
        { uid: defneId, rid: 'rol_game_member' },
      ],
      channels: [
        { id: 'chn_game_taktik', name: 'taktik-odasi', type: 'text', topic: 'Takım stratejileri ve maç sonu analizleri', pos: 0 },
        { id: 'chn_game_turnuva', name: 'turnuva-kayit', type: 'text', topic: 'Hafta sonu lig eşleşmeleri', pos: 1 },
        { id: 'chn_game_ses1', name: 'Takım Odası Alfa', type: 'voice', topic: 'Düşük gecikmeli sesli iletişim', pos: 2 },
      ],
      messages: [
        { chn: 'chn_game_taktik', uid: keremId, text: 'Akşamki turnuva öncesi Takım Odası Alfa kanalında buluşuyoruz.', age: 7200_000 },
      ],
    },
    {
      id: srvMusic,
      roles: [
        { id: 'rol_music_admin', name: 'Prodüktör', color: '#F59E0B', pos: 100, perms: ALL_PERMISSIONS, def: 0 },
        { id: 'rol_music_member', name: 'Dinleyici', color: '#8B5CF6', pos: 10, perms: ['SEND_MESSAGES'], def: 1 },
      ],
      members: [
        { uid: defneId, rid: 'rol_music_admin' },
        { uid: ardaId, rid: 'rol_music_member' },
      ],
      channels: [
        { id: 'chn_music_miks', name: 'miks-paylasim', type: 'text', topic: 'Kayıtsız WAV/FLAC dosya paylaşımı ve geri bildirim', pos: 0 },
        { id: 'chn_music_ses1', name: 'Canlı Dinleti', type: 'voice', topic: 'Akustik oturumlar', pos: 1 },
      ],
      messages: [
        { chn: 'chn_music_miks', uid: defneId, text: 'Yeni ambient ses paketi yüklemeye hazır, yüksek kaliteli dosyaları paylaşabilirsiniz.', age: 5400_000 },
      ],
    },
  ];

  const channelKeys = new Map<string, string>();

  for (const srv of serverSeeds) {
    for (const r of srv.roles) {
      insertRole.run(r.id, srv.id, r.name, r.color, r.pos, JSON.stringify(r.perms), r.def);
    }
    for (const m of srv.members) {
      insertMember.run(srv.id, m.uid, m.rid, now - 5 * day);
    }
    for (const c of srv.channels) {
      const keyB64 = crypto.randomBytes(32).toString('base64');
      channelKeys.set(c.id, keyB64);
      insertChannel.run(c.id, srv.id, c.name, c.type, c.topic, c.pos, keyB64, now - 5 * day);
    }
    for (let i = 0; i < srv.messages.length; i++) {
      const msg = srv.messages[i];
      const keyB64 = channelKeys.get(msg.chn)!;
      const enc = encryptWithAesGcm(msg.text, keyB64);
      insertMsg.run(`msg_seed_${srv.id}_${i}`, msg.chn, msg.uid, enc.ciphertext, enc.iv, now - msg.age);
    }
  }

  db.prepare(`
    INSERT INTO audit_logs (id, server_id, actor_id, target_user_id, action, details, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run('aud_seed_1', srvTech, ardaId, defneId, 'ROLE_ASSIGNED', 'Moderatör rolü atandı', now - 4 * day);

  const insertAnalytics = db.prepare(`
    INSERT INTO analytics_events (id, event_type, user_id, server_id, channel_id, bytes, duration_sec, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const seedPattern = [
    { d: 6, msgs: 18, files: 3, voice: 4 },
    { d: 5, msgs: 24, files: 5, voice: 6 },
    { d: 4, msgs: 31, files: 4, voice: 5 },
    { d: 3, msgs: 27, files: 7, voice: 8 },
    { d: 2, msgs: 42, files: 6, voice: 9 },
    { d: 1, msgs: 38, files: 8, voice: 7 },
    { d: 0, msgs: 16, files: 3, voice: 4 },
  ];

  const userPool = [ardaId, defneId, keremId];
  const chnPool = ['chn_tech_genel', 'chn_tech_kod', 'chn_game_taktik', 'chn_music_miks'];
  let idx = 0;
  for (const row of seedPattern) {
    const baseTs = now - row.d * day;
    for (let i = 0; i < row.msgs; i++) {
      const u = userPool[(i + row.d) % userPool.length];
      const c = chnPool[(i + row.d) % chnPool.length];
      const s = c.startsWith('chn_tech') ? srvTech : c.startsWith('chn_game') ? srvGame : srvMusic;
      insertAnalytics.run(`ana_m_${idx++}`, 'message_sent', u, s, c, 0, 0, baseTs - i * 900_000);
    }
    for (let i = 0; i < row.files; i++) {
      const u = userPool[i % userPool.length];
      insertAnalytics.run(`ana_f_${idx++}`, 'file_uploaded', u, srvTech, 'chn_tech_kod', 1024 * 512 * (i + 1), 0, baseTs - i * 1800_000);
    }
    for (let i = 0; i < row.voice; i++) {
      const u = userPool[i % userPool.length];
      insertAnalytics.run(`ana_v_${idx++}`, 'voice_joined', u, srvTech, 'chn_tech_ses1', 0, 420 + i * 180, baseTs - i * 2400_000);
    }
  }
}

export function enrollUserInStarterServers(userId: string): void {
  const servers = db.prepare('SELECT id FROM servers WHERE is_public = 1').all() as { id: string }[];
  const now = Date.now();
  const findDefaultRole = db.prepare('SELECT id FROM roles WHERE server_id = ? AND is_default = 1 LIMIT 1');
  const insertMember = db.prepare('INSERT OR IGNORE INTO server_members (server_id, user_id, role_id, is_muted, joined_at) VALUES (?, ?, ?, 0, ?)');

  for (const srv of servers) {
    const role = findDefaultRole.get(srv.id) as { id: string } | undefined;
    if (role) {
      insertMember.run(srv.id, userId, role.id, now);
    }
  }

  db.prepare(`
    INSERT INTO notifications (id, user_id, type, title, body, link_target, is_read, created_at)
    VALUES (?, ?, ?, ?, ?, ?, 0, ?)
  `).run(
    `ntf_${crypto.randomUUID()}`,
    userId,
    'system',
    'TRDiscord’a Hoş Geldiniz',
    'Başlangıç topluluk sunucularına katıldınız. Tüm mesajlarınız AES-256-GCM ile uçtan uca şifrelenir.',
    JSON.stringify({ view: 'server', serverId: 'srv_yazilim_tr', channelId: 'chn_tech_genel' }),
    now
  );
}
