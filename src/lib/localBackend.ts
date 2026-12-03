import { encryptText, generateIdentityKeyPair, importChannelAesKey } from './crypto';
import type {
  AnalyticsData,
  AuditLogEntry,
  BannedMember,
  Channel,
  DiscoverServer,
  DmThread,
  EncryptedMessage,
  FileAttachment,
  FriendshipItem,
  NotificationItem,
  Role,
  ServerItem,
  ServerMember,
  UserProfile,
  VoiceParticipant,
} from '../types';

const DB_STORAGE_KEY = 'trdiscord_static_site_v1';
const IDB_NAME = 'trdiscord_files_db';
const IDB_STORE = 'files';

interface StoredUser extends UserProfile {
  passwordHash: string;
  isSystem: boolean;
  createdAt: number;
}

interface StoredServer {
  id: string;
  name: string;
  description: string;
  iconUrl: string | null;
  ownerId: string;
  inviteCode: string;
  isPublic: boolean;
  createdAt: number;
}

interface StoredMember {
  serverId: string;
  userId: string;
  roleId: string;
  isMuted: boolean;
  joinedAt: number;
}

interface StoredBan {
  serverId: string;
  userId: string;
  bannedBy: string;
  reason: string;
  createdAt: number;
}

interface StoredMessage {
  id: string;
  channelId: string | null;
  dmThreadId: string | null;
  senderId: string;
  ciphertext: string;
  iv: string;
  isEncrypted: boolean;
  attachmentId: string | null;
  editedAt: number | null;
  createdAt: number;
}

interface StoredFileMeta {
  id: string;
  uploaderId: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  isAvatar: boolean;
  dataUrl?: string;
  createdAt: number;
}

interface StoredFriendship {
  id: string;
  requesterId: string;
  addresseeId: string;
  status: 'pending' | 'accepted' | 'rejected';
  createdAt: number;
  updatedAt: number;
}

interface StoredNotification extends NotificationItem {
  userId: string;
}

interface StoredAuditLog {
  id: string;
  serverId: string;
  actorId: string;
  targetUserId: string | null;
  action: string;
  details: string;
  createdAt: number;
}

interface StoredAnalyticsEvent {
  id: string;
  eventType: string;
  userId: string;
  serverId: string | null;
  channelId: string | null;
  bytes: number;
  durationSec: number;
  createdAt: number;
}

interface StaticDatabase {
  users: StoredUser[];
  servers: StoredServer[];
  roles: Role[];
  members: StoredMember[];
  bans: StoredBan[];
  channels: Channel[];
  files: StoredFileMeta[];
  messages: StoredMessage[];
  friendships: StoredFriendship[];
  notifications: StoredNotification[];
  auditLogs: StoredAuditLog[];
  analyticsEvents: StoredAnalyticsEvent[];
}

const ALL_PERMISSIONS = [
  'ADMINISTRATOR',
  'MANAGE_CHANNELS',
  'MANAGE_ROLES',
  'MANAGE_MESSAGES',
  'KICK_MEMBERS',
  'BAN_MEMBERS',
  'MUTE_MEMBERS',
  'SEND_MESSAGES',
];

function randomId(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${rand}`;
}

function randomBase64Key(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

async function hashPasswordClient(password: string, saltHex?: string): Promise<string> {
  const saltBytes = new Uint8Array(16);
  if (!saltHex) {
    if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
      crypto.getRandomValues(saltBytes);
    } else {
      for (let i = 0; i < 16; i++) saltBytes[i] = Math.floor(Math.random() * 256);
    }
  }
  const salt =
    saltHex ||
    Array.from(saltBytes)
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  const enc = new TextEncoder().encode(`${salt}:${password}`);
  if (typeof crypto !== 'undefined' && typeof crypto.subtle !== 'undefined') {
    const digest = await crypto.subtle.digest('SHA-256', enc);
    const hashHex = Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
    return `${salt}:${hashHex}`;
  }
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < enc.length; i++) {
    h1 = Math.imul(h1 ^ enc[i], 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ (enc[i] + i), 0x85ebca6b) >>> 0;
  }
  return `${salt}:${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`;
}

async function verifyPasswordClient(password: string, stored: string): Promise<boolean> {
  const parts = stored.split(':');
  if (parts.length !== 2) return false;
  const check = await hashPasswordClient(password, parts[0]);
  return check === stored;
}

// IndexedDB helpers for unlimited file storage
function openFilesIdb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function saveFileBlobToIdb(fileId: string, blob: Blob): Promise<void> {
  const db = await openFilesIdb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, 'readwrite');
    tx.objectStore(IDB_STORE).put(blob, fileId);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function getFileBlobFromIdb(fileId: string): Promise<Blob | null> {
  const db = await openFilesIdb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, 'readonly');
    const req = tx.objectStore(IDB_STORE).get(fileId);
    req.onsuccess = () => resolve((req.result as Blob | undefined) ?? null);
    req.onerror = () => reject(req.error);
  });
}

// In-memory fallback + localStorage persistence
let memDb: StaticDatabase | null = null;
const sessions = new Map<string, string>(); // token -> userId (kept strictly in JS memory)

// Cross-tab real-time channel
type RealtimeListener = (payload: Record<string, unknown>) => void;
const listeners = new Set<RealtimeListener>();
const channel =
  typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('trdiscord_realtime_v1') : null;

const voiceParticipantsState: Record<string, VoiceParticipant[]> = {};
const onlineUsersSet = new Set<string>();

if (channel) {
  channel.onmessage = (ev) => {
    const data = ev.data as Record<string, unknown>;
    if (!data || typeof data.type !== 'string') return;
    if (data.type === 'db:sync') {
      memDb = null;
      loadDbSync();
    }
    for (const cb of listeners) cb(data);
  };
}

function emitRealtime(payload: Record<string, unknown>): void {
  for (const cb of listeners) cb(payload);
  try {
    channel?.postMessage(payload);
  } catch {
    // Ignore broadcast errors
  }
}

export function subscribeStaticRealtime(cb: RealtimeListener): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

export function handleStaticWsSend(
  currentUser: UserProfile,
  msg: Record<string, unknown>
): void {
  const type = String(msg.type || '');
  if (type === 'auth') {
    onlineUsersSet.add(currentUser.id);
    emitRealtime({
      type: 'auth:ok',
      onlineUserIds: Array.from(onlineUsersSet),
      voiceState: voiceParticipantsState,
    });
    emitRealtime({ type: 'presence:update', onlineUserIds: Array.from(onlineUsersSet) });
    return;
  }

  if (type === 'typing:start') {
    emitRealtime({
      type: 'typing:indicator',
      channelId: msg.channelId ?? null,
      dmPeerId: msg.dmPeerId ?? null,
      userId: currentUser.id,
      displayName: currentUser.displayName,
    });
    return;
  }

  if (type === 'voice:join' && typeof msg.channelId === 'string') {
    const chId = msg.channelId;
    for (const [k, list] of Object.entries(voiceParticipantsState)) {
      const filtered = list.filter((p) => p.userId !== currentUser.id);
      if (filtered.length !== list.length) {
        voiceParticipantsState[k] = filtered;
        emitRealtime({ type: 'voice:participants', channelId: k, participants: filtered });
      }
    }
    const existing = voiceParticipantsState[chId] ?? [];
    const next = [
      ...existing.filter((p) => p.userId !== currentUser.id),
      {
        userId: currentUser.id,
        username: currentUser.username,
        displayName: currentUser.displayName,
        avatarUrl: currentUser.avatarUrl,
        muted: Boolean(msg.muted),
        deafened: Boolean(msg.deafened),
        speaking: false,
      },
    ];
    voiceParticipantsState[chId] = next;
    emitRealtime({ type: 'voice:participants', channelId: chId, participants: next });
    return;
  }

  if (type === 'voice:leave') {
    for (const [k, list] of Object.entries(voiceParticipantsState)) {
      const filtered = list.filter((p) => p.userId !== currentUser.id);
      if (filtered.length !== list.length) {
        voiceParticipantsState[k] = filtered;
        emitRealtime({ type: 'voice:participants', channelId: k, participants: filtered });
        const db = loadDbSync();
        db.analyticsEvents.push({
          id: randomId('ana'),
          eventType: 'voice_joined',
          userId: currentUser.id,
          serverId: db.channels.find((c) => c.id === k)?.serverId ?? null,
          channelId: k,
          bytes: 0,
          durationSec: 60,
          createdAt: Date.now(),
        });
        saveDb(db);
      }
    }
    return;
  }

  if (type === 'voice:state') {
    for (const [k, list] of Object.entries(voiceParticipantsState)) {
      const idx = list.findIndex((p) => p.userId === currentUser.id);
      if (idx !== -1) {
        list[idx] = {
          ...list[idx],
          muted: Boolean(msg.muted),
          deafened: Boolean(msg.deafened),
          speaking: Boolean(msg.speaking) && !Boolean(msg.muted),
        };
        emitRealtime({ type: 'voice:participants', channelId: k, participants: [...list] });
      }
    }
    return;
  }

  if (type.startsWith('call:') || type.startsWith('rtc:')) {
    emitRealtime({
      ...msg,
      fromUserId: currentUser.id,
      fromDisplayName: currentUser.displayName,
      fromAvatarUrl: currentUser.avatarUrl,
    });
  }
}

function loadDbSync(): StaticDatabase {
  if (memDb) return memDb;
  try {
    const raw = localStorage.getItem(DB_STORAGE_KEY);
    if (raw) {
      memDb = JSON.parse(raw) as StaticDatabase;
      return memDb;
    }
  } catch {
    // Ignore storage restriction
  }
  memDb = {
    users: [],
    servers: [],
    roles: [],
    members: [],
    bans: [],
    channels: [],
    files: [],
    messages: [],
    friendships: [],
    notifications: [],
    auditLogs: [],
    analyticsEvents: [],
  };
  return memDb;
}

function saveDb(db: StaticDatabase): void {
  memDb = db;
  try {
    localStorage.setItem(DB_STORAGE_KEY, JSON.stringify(db));
    channel?.postMessage({ type: 'db:sync' });
  } catch {
    // Fallback to in-memory if localStorage is full/blocked
  }
}

let seededPromise: Promise<void> | null = null;

async function ensureSeeded(): Promise<StaticDatabase> {
  const db = loadDbSync();
  if (db.servers.length > 0) return db;
  if (seededPromise) {
    await seededPromise;
    return loadDbSync();
  }

  seededPromise = (async () => {
    const now = Date.now();
    const day = 86_400_000;

    const kpArda = await generateIdentityKeyPair();
    const kpDefne = await generateIdentityKeyPair();
    const kpKerem = await generateIdentityKeyPair();

    const ardaId = 'usr_arda_dev';
    const defneId = 'usr_defne_ui';
    const keremId = 'usr_kerem_ops';

    db.users.push(
      {
        id: ardaId,
        username: 'arda_dev',
        displayName: 'Arda Yılmaz',
        email: 'arda@trdiscord.local',
        passwordHash: '',
        avatarUrl: './src/assets/images/avatar_community_mod_1796238928718.jpg',
        bio: 'Sistem mimarı & açık kaynak geliştirici. Güvenli iletişim protokolleri üzerine çalışıyor.',
        customStatus: 'Mimari incelemede',
        statusMode: 'online',
        theme: 'dark',
        publicKeyJwk: kpArda.publicKeyJwk,
        encryptedPrivateKey: '',
        isSystem: true,
        createdAt: now - 10 * day,
      },
      {
        id: defneId,
        username: 'defne_ui',
        displayName: 'Defne Kaya',
        email: 'defne@trdiscord.local',
        passwordHash: '',
        avatarUrl: './src/assets/images/avatar_community_designer_1796238925899.jpg',
        bio: 'Ürün tasarımcısı & tipografi meraklısı. Tasarım sistemleri ve erişilebilirlik.',
        customStatus: 'Figma prototipleri hazırlıyor',
        statusMode: 'online',
        theme: 'dark',
        publicKeyJwk: kpDefne.publicKeyJwk,
        encryptedPrivateKey: '',
        isSystem: true,
        createdAt: now - 9 * day,
      },
      {
        id: keremId,
        username: 'kerem_ops',
        displayName: 'Kerem Demir',
        email: 'kerem@trdiscord.local',
        passwordHash: '',
        avatarUrl: null,
        bio: 'Ses mühendisi ve topluluk moderatörü.',
        customStatus: 'Ses kanalında yayında',
        statusMode: 'idle',
        theme: 'dark',
        publicKeyJwk: kpKerem.publicKeyJwk,
        encryptedPrivateKey: '',
        isSystem: true,
        createdAt: now - 8 * day,
      }
    );

    const srvTech = 'srv_yazilim_tr';
    const srvGame = 'srv_strateji_tr';
    const srvMusic = 'srv_akustik_tr';

    db.servers.push(
      {
        id: srvTech,
        name: 'TR Yazılım & Mimari',
        description: 'Türkiye yazılım geliştirici, sistem mimarisi ve açık kaynak topluluğu.',
        iconUrl: './src/assets/images/server_tech_emblem_1796238924279.jpg',
        ownerId: ardaId,
        inviteCode: 'TRYAZILIM',
        isPublic: true,
        createdAt: now - 10 * day,
      },
      {
        id: srvGame,
        name: 'Strateji & E-Spor',
        description: 'Rekabetçi takım koordinasyonu, turnuva analizleri ve sesli lobi.',
        iconUrl: './src/assets/images/server_gaming_emblem_1796238924046.jpg',
        ownerId: keremId,
        inviteCode: 'TRSTRATEJI',
        isPublic: true,
        createdAt: now - 8 * day,
      },
      {
        id: srvMusic,
        name: 'Akustik Stüdyo',
        description: 'Müzik prodüksiyon, miksaj teknikleri ve canlı dinleti odaları.',
        iconUrl: './src/assets/images/server_music_emblem_1796238924945.jpg',
        ownerId: defneId,
        inviteCode: 'TRAKUSTIK',
        isPublic: true,
        createdAt: now - 6 * day,
      }
    );

    db.roles.push(
      { id: 'rol_tech_admin', serverId: srvTech, name: 'Kurucu', color: '#F59E0B', position: 100, permissions: [...ALL_PERMISSIONS], isDefault: false },
      { id: 'rol_tech_mod', serverId: srvTech, name: 'Moderatör', color: '#10B981', position: 50, permissions: ['MANAGE_CHANNELS', 'MANAGE_MESSAGES', 'KICK_MEMBERS', 'MUTE_MEMBERS', 'SEND_MESSAGES'], isDefault: false },
      { id: 'rol_tech_member', serverId: srvTech, name: 'Geliştirici', color: '#6366F1', position: 10, permissions: ['SEND_MESSAGES'], isDefault: true },
      { id: 'rol_game_admin', serverId: srvGame, name: 'Kaptan', color: '#EF4444', position: 100, permissions: [...ALL_PERMISSIONS], isDefault: false },
      { id: 'rol_game_mod', serverId: srvGame, name: 'Hakem', color: '#10B981', position: 50, permissions: ['MANAGE_MESSAGES', 'KICK_MEMBERS', 'MUTE_MEMBERS', 'SEND_MESSAGES'], isDefault: false },
      { id: 'rol_game_member', serverId: srvGame, name: 'Oyuncu', color: '#64748B', position: 10, permissions: ['SEND_MESSAGES'], isDefault: true },
      { id: 'rol_music_admin', serverId: srvMusic, name: 'Prodüktör', color: '#F59E0B', position: 100, permissions: [...ALL_PERMISSIONS], isDefault: false },
      { id: 'rol_music_member', serverId: srvMusic, name: 'Dinleyici', color: '#8B5CF6', position: 10, permissions: ['SEND_MESSAGES'], isDefault: true }
    );

    db.members.push(
      { serverId: srvTech, userId: ardaId, roleId: 'rol_tech_admin', isMuted: false, joinedAt: now - 5 * day },
      { serverId: srvTech, userId: defneId, roleId: 'rol_tech_mod', isMuted: false, joinedAt: now - 5 * day },
      { serverId: srvTech, userId: keremId, roleId: 'rol_tech_member', isMuted: false, joinedAt: now - 5 * day },
      { serverId: srvGame, userId: keremId, roleId: 'rol_game_admin', isMuted: false, joinedAt: now - 5 * day },
      { serverId: srvGame, userId: ardaId, roleId: 'rol_game_mod', isMuted: false, joinedAt: now - 5 * day },
      { serverId: srvGame, userId: defneId, roleId: 'rol_game_member', isMuted: false, joinedAt: now - 5 * day },
      { serverId: srvMusic, userId: defneId, roleId: 'rol_music_admin', isMuted: false, joinedAt: now - 5 * day },
      { serverId: srvMusic, userId: ardaId, roleId: 'rol_music_member', isMuted: false, joinedAt: now - 5 * day }
    );

    const channelsSeed: Channel[] = [
      { id: 'chn_tech_genel', serverId: srvTech, name: 'genel-sohbet', type: 'text', topic: 'Topluluk duyuruları ve günlük teknoloji sohbetleri (Uçtan uca şifreli)', position: 0, e2eeKeyB64: randomBase64Key() },
      { id: 'chn_tech_kod', serverId: srvTech, name: 'kod-inceleme', type: 'text', topic: 'Mimari tartışmalar, Pull Request incelemeleri ve dosya paylaşımı', position: 1, e2eeKeyB64: randomBase64Key() },
      { id: 'chn_tech_duyuru', serverId: srvTech, name: 'duyurular', type: 'text', topic: 'Resmi sürüm notları ve topluluk etkinlikleri', position: 2, e2eeKeyB64: randomBase64Key() },
      { id: 'chn_tech_ses1', serverId: srvTech, name: 'Kodlama Lobisi', type: 'voice', topic: 'Eşli programlama ve sesli tartışma odası', position: 3, e2eeKeyB64: randomBase64Key() },
      { id: 'chn_tech_ses2', serverId: srvTech, name: 'Mimari Toplantı', type: 'voice', topic: 'Haftalık teknik değerlendirme odası', position: 4, e2eeKeyB64: randomBase64Key() },
      { id: 'chn_game_taktik', serverId: srvGame, name: 'taktik-odasi', type: 'text', topic: 'Takım stratejileri ve maç sonu analizleri', position: 0, e2eeKeyB64: randomBase64Key() },
      { id: 'chn_game_turnuva', serverId: srvGame, name: 'turnuva-kayit', type: 'text', topic: 'Hafta sonu lig eşleşmeleri', position: 1, e2eeKeyB64: randomBase64Key() },
      { id: 'chn_game_ses1', serverId: srvGame, name: 'Takım Odası Alfa', type: 'voice', topic: 'Düşük gecikmeli sesli iletişim', position: 2, e2eeKeyB64: randomBase64Key() },
      { id: 'chn_music_miks', serverId: srvMusic, name: 'miks-paylasim', type: 'text', topic: 'Kayıtsız WAV/FLAC dosya paylaşımı ve geri bildirim', position: 0, e2eeKeyB64: randomBase64Key() },
      { id: 'chn_music_ses1', serverId: srvMusic, name: 'Canlı Dinleti', type: 'voice', topic: 'Akustik oturumlar', position: 1, e2eeKeyB64: randomBase64Key() },
    ];
    db.channels.push(...channelsSeed);

    const seedMsgs = [
      { chn: 'chn_tech_genel', uid: ardaId, text: 'TRDiscord topluluğuna hoş geldiniz! Bu kanaldaki tüm mesajlar tarayıcınızda AES-256-GCM ile uçtan uca şifrelenmektedir.', age: 3600_000 * 5 },
      { chn: 'chn_tech_genel', uid: defneId, text: 'Selamlar! Karanlık ve aydınlık tema geçişini ayarlar menüsünden deneyebilirsiniz, arayüz mobil cihazlarda da tam uyumlu çalışıyor.', age: 3600_000 * 3 },
      { chn: 'chn_tech_genel', uid: keremId, text: 'Sesli kanallar doğrudan tarayıcıda çalışıyor. Üst araç çubuğundan analiz panelini inceleyebilir ve CSV/PDF dışa aktarabilirsiniz.', age: 3600_000 },
      { chn: 'chn_tech_kod', uid: ardaId, text: 'Büyük boyutlu tasarım dosyaları veya arşivleri doğrudan sürükleyip bırakarak sınırsız kapasiteyle paylaşabilirsiniz.', age: 1800_000 },
      { chn: 'chn_game_taktik', uid: keremId, text: 'Akşamki turnuva öncesi Takım Odası Alfa kanalında buluşuyoruz.', age: 7200_000 },
      { chn: 'chn_music_miks', uid: defneId, text: 'Yeni ambient ses paketi yüklemeye hazır, yüksek kaliteli dosyaları paylaşabilirsiniz.', age: 5400_000 },
    ];

    for (let i = 0; i < seedMsgs.length; i++) {
      const m = seedMsgs[i];
      const ch = channelsSeed.find((c) => c.id === m.chn)!;
      const key = await importChannelAesKey(ch.e2eeKeyB64);
      const enc = await encryptText(m.text, key);
      db.messages.push({
        id: `msg_seed_${i}`,
        channelId: m.chn,
        dmThreadId: null,
        senderId: m.uid,
        ciphertext: enc.ciphertext,
        iv: enc.iv,
        isEncrypted: true,
        attachmentId: null,
        editedAt: null,
        createdAt: now - m.age,
      });
    }

    db.auditLogs.push({
      id: 'aud_seed_1',
      serverId: srvTech,
      actorId: ardaId,
      targetUserId: defneId,
      action: 'ROLE_ASSIGNED',
      details: 'Moderatör rolü atandı',
      createdAt: now - 4 * day,
    });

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
        db.analyticsEvents.push({
          id: `ana_m_${idx++}`,
          eventType: 'message_sent',
          userId: u,
          serverId: s,
          channelId: c,
          bytes: 0,
          durationSec: 0,
          createdAt: baseTs - i * 900_000,
        });
      }
      for (let i = 0; i < row.files; i++) {
        const u = userPool[i % userPool.length];
        db.analyticsEvents.push({
          id: `ana_f_${idx++}`,
          eventType: 'file_uploaded',
          userId: u,
          serverId: srvTech,
          channelId: 'chn_tech_kod',
          bytes: 1024 * 512 * (i + 1),
          durationSec: 0,
          createdAt: baseTs - i * 1800_000,
        });
      }
      for (let i = 0; i < row.voice; i++) {
        const u = userPool[i % userPool.length];
        db.analyticsEvents.push({
          id: `ana_v_${idx++}`,
          eventType: 'voice_joined',
          userId: u,
          serverId: srvTech,
          channelId: 'chn_tech_ses1',
          bytes: 0,
          durationSec: 420 + i * 180,
          createdAt: baseTs - i * 2400_000,
        });
      }
    }

    saveDb(db);
  })();

  await seededPromise;
  return loadDbSync();
}

function getMemberPermissions(db: StaticDatabase, serverId: string, userId: string) {
  const isBanned = db.bans.some((b) => b.serverId === serverId && b.userId === userId);
  if (isBanned) return { isMember: false, isBanned: true, isMuted: true, permissions: [] as string[] };
  const srv = db.servers.find((s) => s.id === serverId);
  if (!srv) return { isMember: false, isBanned: false, isMuted: false, permissions: [] as string[] };
  const member = db.members.find((m) => m.serverId === serverId && m.userId === userId);
  if (!member) return { isMember: false, isBanned: false, isMuted: false, permissions: [] as string[] };
  if (srv.ownerId === userId) {
    return { isMember: true, isBanned: false, isMuted: member.isMuted, permissions: [...ALL_PERMISSIONS] };
  }
  const role = db.roles.find((r) => r.id === member.roleId);
  return {
    isMember: true,
    isBanned: false,
    isMuted: member.isMuted,
    permissions: role?.permissions ?? [],
  };
}

function hasPerm(perms: string[], required: string): boolean {
  return perms.includes('ADMINISTRATOR') || perms.includes(required);
}

function createNotif(
  db: StaticDatabase,
  userId: string,
  type: string,
  title: string,
  body: string,
  linkTarget: NotificationItem['linkTarget'] = {}
) {
  const notif: StoredNotification = {
    id: randomId('ntf'),
    userId,
    type,
    title,
    body,
    linkTarget,
    isRead: false,
    createdAt: Date.now(),
  };
  db.notifications.unshift(notif);
  emitRealtime({ type: 'notification:new', notification: notif, targetUserId: userId });
}

function stripUser(u: StoredUser): UserProfile {
  return {
    id: u.id,
    username: u.username,
    displayName: u.displayName,
    email: u.email,
    avatarUrl: u.avatarUrl,
    bio: u.bio,
    customStatus: u.customStatus,
    statusMode: u.statusMode,
    theme: u.theme,
    publicKeyJwk: u.publicKeyJwk,
    encryptedPrivateKey: u.encryptedPrivateKey,
  };
}

function formatMsg(db: StaticDatabase, m: StoredMessage, serverId?: string | null): EncryptedMessage {
  const sender = db.users.find((u) => u.id === m.senderId);
  const member = serverId ? db.members.find((mm) => mm.serverId === serverId && mm.userId === m.senderId) : undefined;
  const role = member ? db.roles.find((r) => r.id === member.roleId) : undefined;
  const file = m.attachmentId ? db.files.find((f) => f.id === m.attachmentId) : undefined;
  return {
    id: m.id,
    channelId: m.channelId,
    dmThreadId: m.dmThreadId,
    senderId: m.senderId,
    senderUsername: sender?.username ?? 'kullanici',
    senderDisplayName: sender?.displayName ?? 'Kullanıcı',
    senderAvatarUrl: sender?.avatarUrl ?? null,
    senderRoleColor: role?.color ?? null,
    senderRoleName: role?.name ?? null,
    ciphertext: m.ciphertext,
    iv: m.iv,
    isEncrypted: m.isEncrypted,
    attachment: file
      ? {
          id: file.id,
          originalName: file.originalName,
          mimeType: file.mimeType,
          sizeBytes: file.sizeBytes,
        }
      : null,
    editedAt: m.editedAt,
    createdAt: m.createdAt,
  };
}

function requireUser(db: StaticDatabase, token: string | null): StoredUser {
  if (!token) throw new Error('Oturum doğrulaması gerekli.');
  const uid = sessions.get(token);
  if (!uid) throw new Error('Oturum süresi dolmuş veya geçersiz.');
  const u = db.users.find((x) => x.id === uid);
  if (!u) throw new Error('Kullanıcı bulunamadı.');
  return u;
}

export async function handleLocalApi<T = unknown>(
  url: string,
  options: RequestInit = {},
  token: string | null
): Promise<T> {
  const db = await ensureSeeded();
  const parsedUrl = new URL(url, 'https://trdiscord.local');
  const path = parsedUrl.pathname;
  const method = (options.method || 'GET').toUpperCase();
  const body =
    typeof options.body === 'string' && options.body
      ? (JSON.parse(options.body) as Record<string, unknown>)
      : {};

  // Auth
  if (path === '/api/auth/register' && method === 'POST') {
    const cleanUsername = String(body.username || '').trim().toLowerCase();
    const cleanDisplay = String(body.displayName || '').trim();
    const cleanEmail = String(body.email || '').trim().toLowerCase();
    const password = String(body.password || '');

    if (!/^[a-z0-9_]{3,24}$/.test(cleanUsername)) {
      throw new Error('Kullanıcı adı 3-24 karakter olmalı ve yalnızca harf, rakam veya _ içermelidir.');
    }
    if (!cleanDisplay || cleanDisplay.length > 40) throw new Error('Görünen ad 1-40 karakter olmalıdır.');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) throw new Error('Geçerli bir e-posta girin.');
    if (password.length < 6) throw new Error('Şifre en az 6 karakter olmalıdır.');
    if (db.users.some((u) => u.username === cleanUsername || u.email === cleanEmail)) {
      throw new Error('Bu kullanıcı adı veya e-posta zaten kayıtlı.');
    }

    const now = Date.now();
    const newUser: StoredUser = {
      id: randomId('usr'),
      username: cleanUsername,
      displayName: cleanDisplay,
      email: cleanEmail,
      passwordHash: await hashPasswordClient(password),
      avatarUrl: null,
      bio: '',
      customStatus: 'TRDiscord kullanıyor',
      statusMode: 'online',
      theme: 'dark',
      publicKeyJwk: String(body.publicKeyJwk || ''),
      encryptedPrivateKey: String(body.encryptedPrivateKey || ''),
      isSystem: false,
      createdAt: now,
    };
    db.users.push(newUser);

    for (const srv of db.servers.filter((s) => s.isPublic)) {
      const defRole = db.roles.find((r) => r.serverId === srv.id && r.isDefault);
      if (defRole) {
        db.members.push({
          serverId: srv.id,
          userId: newUser.id,
          roleId: defRole.id,
          isMuted: false,
          joinedAt: now,
        });
      }
    }

    createNotif(
      db,
      newUser.id,
      'system',
      'TRDiscord’a Hoş Geldiniz',
      'Başlangıç topluluk sunucularına katıldınız. Tüm mesajlarınız AES-256-GCM ile uçtan uca şifrelenir.',
      { view: 'server', serverId: 'srv_yazilim_tr', channelId: 'chn_tech_genel' }
    );

    const newToken = randomId('tok');
    sessions.set(newToken, newUser.id);
    onlineUsersSet.add(newUser.id);
    saveDb(db);
    emitRealtime({ type: 'directory:updated' });
    return { token: newToken, user: stripUser(newUser) } as T;
  }

  if (path === '/api/auth/login' && method === 'POST') {
    const clean = String(body.identifier || '').trim().toLowerCase();
    const password = String(body.password || '');
    const user = db.users.find((u) => !u.isSystem && (u.username === clean || u.email === clean));
    if (!user || !(await verifyPasswordClient(password, user.passwordHash))) {
      throw new Error('Kullanıcı adı/e-posta veya şifre hatalı.');
    }
    const newToken = randomId('tok');
    sessions.set(newToken, user.id);
    onlineUsersSet.add(user.id);
    return { token: newToken, user: stripUser(user) } as T;
  }

  if (path === '/api/auth/logout' && method === 'POST') {
    if (token) sessions.delete(token);
    return { ok: true } as T;
  }

  const user = requireUser(db, token);

  if (path === '/api/auth/me' && method === 'GET') {
    return { user: stripUser(user) } as T;
  }

  if (path === '/api/profile' && method === 'PATCH') {
    if (typeof body.displayName === 'string' && body.displayName.trim()) {
      user.displayName = body.displayName.trim().slice(0, 40);
    }
    if (typeof body.bio === 'string') user.bio = body.bio.trim().slice(0, 240);
    if (typeof body.customStatus === 'string') user.customStatus = body.customStatus.trim().slice(0, 80);
    if (typeof body.statusMode === 'string' && ['online', 'idle', 'dnd', 'offline'].includes(body.statusMode)) {
      user.statusMode = body.statusMode as UserProfile['statusMode'];
    }
    if (body.theme === 'light' || body.theme === 'dark') user.theme = body.theme;
    if (body.avatarUrl === null || typeof body.avatarUrl === 'string') {
      user.avatarUrl = body.avatarUrl;
    }
    saveDb(db);
    emitRealtime({ type: 'user:updated' });
    return { user: stripUser(user) } as T;
  }

  // Servers
  if (path === '/api/servers' && method === 'GET') {
    const list: ServerItem[] = [];
    for (const s of db.servers) {
      const access = getMemberPermissions(db, s.id, user.id);
      if (!access.isMember) continue;
      const mem = db.members.find((m) => m.serverId === s.id && m.userId === user.id)!;
      const role = db.roles.find((r) => r.id === mem.roleId);
      list.push({
        id: s.id,
        name: s.name,
        description: s.description,
        iconUrl: s.iconUrl,
        ownerId: s.ownerId,
        inviteCode: s.inviteCode,
        myRole: {
          id: mem.roleId,
          name: role?.name ?? 'Üye',
          color: role?.color ?? '#6366F1',
          permissions: access.permissions,
          isMuted: access.isMuted,
        },
        memberCount: db.members.filter((m) => m.serverId === s.id).length,
        channels: db.channels.filter((c) => c.serverId === s.id).sort((a, b) => a.position - b.position),
        roles: db.roles.filter((r) => r.serverId === s.id).sort((a, b) => b.position - a.position),
      });
    }
    return { servers: list } as T;
  }

  if (path === '/api/servers/discover' && method === 'GET') {
    const discover: DiscoverServer[] = db.servers
      .filter(
        (s) =>
          s.isPublic &&
          !db.members.some((m) => m.serverId === s.id && m.userId === user.id) &&
          !db.bans.some((b) => b.serverId === s.id && b.userId === user.id)
      )
      .map((s) => ({
        id: s.id,
        name: s.name,
        description: s.description,
        iconUrl: s.iconUrl,
        inviteCode: s.inviteCode,
        memberCount: db.members.filter((m) => m.serverId === s.id).length,
      }));
    return { servers: discover } as T;
  }

  if (path === '/api/servers' && method === 'POST') {
    const cleanName = String(body.name || '').trim().slice(0, 50);
    if (!cleanName) throw new Error('Sunucu adı zorunludur.');
    const now = Date.now();
    const serverId = randomId('srv');
    const inviteCode = Math.random().toString(36).slice(2, 10).toUpperCase();
    db.servers.push({
      id: serverId,
      name: cleanName,
      description: String(body.description || '').trim().slice(0, 200),
      iconUrl: null,
      ownerId: user.id,
      inviteCode,
      isPublic: true,
      createdAt: now,
    });
    const adminRoleId = randomId('rol');
    const modRoleId = randomId('rol');
    const memberRoleId = randomId('rol');
    db.roles.push(
      { id: adminRoleId, serverId, name: 'Kurucu', color: '#F59E0B', position: 100, permissions: [...ALL_PERMISSIONS], isDefault: false },
      { id: modRoleId, serverId, name: 'Moderatör', color: '#10B981', position: 50, permissions: ['MANAGE_CHANNELS', 'MANAGE_MESSAGES', 'KICK_MEMBERS', 'MUTE_MEMBERS', 'SEND_MESSAGES'], isDefault: false },
      { id: memberRoleId, serverId, name: 'Üye', color: '#6366F1', position: 10, permissions: ['SEND_MESSAGES'], isDefault: true }
    );
    db.members.push({ serverId, userId: user.id, roleId: adminRoleId, isMuted: false, joinedAt: now });
    const textChannelId = randomId('chn');
    const voiceChannelId = randomId('chn');
    db.channels.push(
      { id: textChannelId, serverId, name: 'genel-sohbet', type: 'text', topic: 'Uçtan uca şifreli genel sohbet kanalı', position: 0, e2eeKeyB64: randomBase64Key() },
      { id: voiceChannelId, serverId, name: 'Sesli Sohbet', type: 'voice', topic: 'Topluluk sesli iletişim odası', position: 1, e2eeKeyB64: randomBase64Key() }
    );
    db.auditLogs.push({
      id: randomId('aud'),
      serverId,
      actorId: user.id,
      targetUserId: null,
      action: 'SERVER_CREATED',
      details: `"${cleanName}" sunucusu oluşturuldu`,
      createdAt: now,
    });
    saveDb(db);
    emitRealtime({ type: 'server:updated', serverId });
    return { serverId, defaultChannelId: textChannelId } as T;
  }

  if (path === '/api/servers/join' && method === 'POST') {
    const code = typeof body.inviteCode === 'string' ? body.inviteCode.trim().toUpperCase() : '';
    const srv = code
      ? db.servers.find((s) => s.inviteCode.toUpperCase() === code)
      : db.servers.find((s) => s.id === body.serverId);
    if (!srv) throw new Error('Sunucu veya davet kodu bulunamadı.');
    if (db.bans.some((b) => b.serverId === srv.id && b.userId === user.id)) {
      throw new Error('Bu sunucudan yasaklandığınız için katılamazsınız.');
    }
    if (!db.members.some((m) => m.serverId === srv.id && m.userId === user.id)) {
      const defRole = db.roles.find((r) => r.serverId === srv.id && r.isDefault);
      if (defRole) {
        db.members.push({ serverId: srv.id, userId: user.id, roleId: defRole.id, isMuted: false, joinedAt: Date.now() });
      }
    }
    saveDb(db);
    emitRealtime({ type: 'server:updated', serverId: srv.id });
    return { serverId: srv.id, name: srv.name } as T;
  }

  // Server scoped routes
  const serverMembersMatch = path.match(/^\/api\/servers\/([^/]+)\/members$/);
  if (serverMembersMatch && method === 'GET') {
    const serverId = serverMembersMatch[1];
    const access = getMemberPermissions(db, serverId, user.id);
    if (!access.isMember) throw new Error('Bu sunucunun üye listesine erişim yetkiniz yok.');
    const membersList: ServerMember[] = db.members
      .filter((m) => m.serverId === serverId)
      .map((m) => {
        const u = db.users.find((x) => x.id === m.userId)!;
        const r = db.roles.find((x) => x.id === m.roleId)!;
        return {
          id: u.id,
          username: u.username,
          displayName: u.displayName,
          avatarUrl: u.avatarUrl,
          bio: u.bio,
          customStatus: u.customStatus,
          statusMode: u.statusMode,
          isOnline: u.isSystem || (onlineUsersSet.has(u.id) && u.statusMode !== 'offline'),
          publicKeyJwk: u.publicKeyJwk,
          roleId: r.id,
          roleName: r.name,
          roleColor: r.color,
          rolePosition: r.position,
          isMuted: m.isMuted,
          joinedAt: m.joinedAt,
        };
      })
      .sort((a, b) => b.rolePosition - a.rolePosition);
    return { members: membersList } as T;
  }

  const createChnMatch = path.match(/^\/api\/servers\/([^/]+)\/channels$/);
  if (createChnMatch && method === 'POST') {
    const serverId = createChnMatch[1];
    const access = getMemberPermissions(db, serverId, user.id);
    if (!access.isMember || !hasPerm(access.permissions, 'MANAGE_CHANNELS')) {
      throw new Error('Kanal oluşturma yetkiniz bulunmuyor.');
    }
    const type = body.type === 'voice' ? 'voice' : 'text';
    const rawName = String(body.name || '').trim();
    const cleanName =
      type === 'text'
        ? rawName.toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9ğüşıöç-]/gi, '').slice(0, 32) || 'yeni-kanal'
        : rawName.slice(0, 32);
    const maxPos = db.channels.filter((c) => c.serverId === serverId).reduce((m, c) => Math.max(m, c.position), 0);
    const ch: Channel = {
      id: randomId('chn'),
      serverId,
      name: cleanName,
      type,
      topic: String(body.topic || '').trim().slice(0, 140),
      position: maxPos + 1,
      e2eeKeyB64: randomBase64Key(),
    };
    db.channels.push(ch);
    db.auditLogs.push({
      id: randomId('aud'),
      serverId,
      actorId: user.id,
      targetUserId: null,
      action: 'CHANNEL_CREATED',
      details: `${type === 'voice' ? 'Sesli' : 'Yazılı'} kanal oluşturuldu: ${cleanName}`,
      createdAt: Date.now(),
    });
    saveDb(db);
    emitRealtime({ type: 'server:updated', serverId });
    return { channel: ch } as T;
  }

  const delChnMatch = path.match(/^\/api\/servers\/([^/]+)\/channels\/([^/]+)$/);
  if (delChnMatch && method === 'DELETE') {
    const [, serverId, channelId] = delChnMatch;
    const access = getMemberPermissions(db, serverId, user.id);
    if (!access.isMember || !hasPerm(access.permissions, 'MANAGE_CHANNELS')) {
      throw new Error('Kanal silme yetkiniz yok.');
    }
    db.channels = db.channels.filter((c) => !(c.id === channelId && c.serverId === serverId));
    saveDb(db);
    emitRealtime({ type: 'server:updated', serverId });
    return { ok: true } as T;
  }

  const createRoleMatch = path.match(/^\/api\/servers\/([^/]+)\/roles$/);
  if (createRoleMatch && method === 'POST') {
    const serverId = createRoleMatch[1];
    const access = getMemberPermissions(db, serverId, user.id);
    if (!access.isMember || !hasPerm(access.permissions, 'MANAGE_ROLES')) {
      throw new Error('Rol oluşturma yetkiniz yok.');
    }
    const name = String(body.name || '').trim().slice(0, 30);
    if (!name) throw new Error('Rol adı zorunludur.');
    const roleId = randomId('rol');
    db.roles.push({
      id: roleId,
      serverId,
      name,
      color: typeof body.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(body.color) ? body.color : '#6366F1',
      position: 30,
      permissions: Array.isArray(body.permissions) ? (body.permissions as string[]) : ['SEND_MESSAGES'],
      isDefault: false,
    });
    db.auditLogs.push({
      id: randomId('aud'),
      serverId,
      actorId: user.id,
      targetUserId: null,
      action: 'ROLE_CREATED',
      details: `"${name}" rolü oluşturuldu`,
      createdAt: Date.now(),
    });
    saveDb(db);
    emitRealtime({ type: 'server:updated', serverId });
    return { id: roleId } as T;
  }

  const delRoleMatch = path.match(/^\/api\/servers\/([^/]+)\/roles\/([^/]+)$/);
  if (delRoleMatch && method === 'DELETE') {
    const [, serverId, roleId] = delRoleMatch;
    const access = getMemberPermissions(db, serverId, user.id);
    if (!access.isMember || !hasPerm(access.permissions, 'MANAGE_ROLES')) {
      throw new Error('Rol silme yetkiniz yok.');
    }
    const role = db.roles.find((r) => r.id === roleId && r.serverId === serverId);
    if (!role || role.isDefault) throw new Error('Varsayılan rol silinemez.');
    const defRole = db.roles.find((r) => r.serverId === serverId && r.isDefault);
    if (defRole) {
      for (const m of db.members) {
        if (m.serverId === serverId && m.roleId === roleId) m.roleId = defRole.id;
      }
    }
    db.roles = db.roles.filter((r) => !(r.id === roleId && r.serverId === serverId));
    saveDb(db);
    emitRealtime({ type: 'server:updated', serverId });
    return { ok: true } as T;
  }

  const assignRoleMatch = path.match(/^\/api\/servers\/([^/]+)\/members\/([^/]+)\/role$/);
  if (assignRoleMatch && method === 'PATCH') {
    const [, serverId, targetUserId] = assignRoleMatch;
    const access = getMemberPermissions(db, serverId, user.id);
    if (!access.isMember || !hasPerm(access.permissions, 'MANAGE_ROLES')) {
      throw new Error('Üye rolü değiştirme yetkiniz yok.');
    }
    const role = db.roles.find((r) => r.id === body.roleId && r.serverId === serverId);
    if (!role) throw new Error('Rol bulunamadı.');
    const mem = db.members.find((m) => m.serverId === serverId && m.userId === targetUserId);
    if (mem) mem.roleId = role.id;
    db.auditLogs.push({
      id: randomId('aud'),
      serverId,
      actorId: user.id,
      targetUserId,
      action: 'ROLE_ASSIGNED',
      details: `${role.name} rolü atandı`,
      createdAt: Date.now(),
    });
    createNotif(db, targetUserId, 'role_assigned', 'Rolünüz Güncellendi', `Sunucuda size "${role.name}" rolü atandı.`, {
      view: 'server',
      serverId,
    });
    saveDb(db);
    emitRealtime({ type: 'server:updated', serverId });
    return { ok: true } as T;
  }

  const modOverviewMatch = path.match(/^\/api\/servers\/([^/]+)\/moderation\/overview$/);
  if (modOverviewMatch && method === 'GET') {
    const serverId = modOverviewMatch[1];
    const access = getMemberPermissions(db, serverId, user.id);
    if (!access.isMember) throw new Error('Erişim yetkiniz yok.');
    const bans: BannedMember[] = db.bans
      .filter((b) => b.serverId === serverId)
      .map((b) => {
        const bu = db.users.find((x) => x.id === b.userId);
        return {
          userId: b.userId,
          username: bu?.username ?? 'kullanici',
          displayName: bu?.displayName ?? 'Kullanıcı',
          avatarUrl: bu?.avatarUrl ?? null,
          reason: b.reason,
          createdAt: b.createdAt,
        };
      });
    const auditLogs: AuditLogEntry[] = db.auditLogs
      .filter((l) => l.serverId === serverId)
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, 60)
      .map((l) => {
        const actor = db.users.find((x) => x.id === l.actorId);
        const target = l.targetUserId ? db.users.find((x) => x.id === l.targetUserId) : null;
        return {
          id: l.id,
          action: l.action,
          details: l.details,
          actorName: actor?.displayName ?? 'Yetkili',
          actorUsername: actor?.username ?? 'yetkili',
          targetName: target?.displayName ?? null,
          createdAt: l.createdAt,
        };
      });
    return { bans, auditLogs } as T;
  }

  const modActionMatch = path.match(/^\/api\/servers\/([^/]+)\/moderation\/(kick|ban|mute)$/);
  if (modActionMatch && method === 'POST') {
    const [, serverId, action] = modActionMatch;
    const access = getMemberPermissions(db, serverId, user.id);
    const permNeeded =
      action === 'kick' ? 'KICK_MEMBERS' : action === 'ban' ? 'BAN_MEMBERS' : 'MUTE_MEMBERS';
    if (!access.isMember || !hasPerm(access.permissions, permNeeded)) {
      throw new Error('Bu moderasyon işlemi için yetkiniz yok.');
    }
    const targetUserId = String(body.targetUserId || '');
    const srv = db.servers.find((s) => s.id === serverId);
    if (!srv || targetUserId === srv.ownerId || (action !== 'mute' && targetUserId === user.id)) {
      throw new Error('Bu kullanıcı üzerinde işlem yapılamaz.');
    }
    const now = Date.now();
    if (action === 'kick') {
      db.members = db.members.filter((m) => !(m.serverId === serverId && m.userId === targetUserId));
      db.auditLogs.push({
        id: randomId('aud'),
        serverId,
        actorId: user.id,
        targetUserId,
        action: 'MEMBER_KICKED',
        details: String(body.reason || 'Kural ihlali'),
        createdAt: now,
      });
      emitRealtime({ type: 'server:removed', serverId, targetUserId });
    } else if (action === 'ban') {
      db.bans = db.bans.filter((b) => !(b.serverId === serverId && b.userId === targetUserId));
      db.bans.push({
        serverId,
        userId: targetUserId,
        bannedBy: user.id,
        reason: String(body.reason || 'Kural ihlali'),
        createdAt: now,
      });
      db.members = db.members.filter((m) => !(m.serverId === serverId && m.userId === targetUserId));
      db.auditLogs.push({
        id: randomId('aud'),
        serverId,
        actorId: user.id,
        targetUserId,
        action: 'MEMBER_BANNED',
        details: String(body.reason || 'Yasaklandı'),
        createdAt: now,
      });
      emitRealtime({ type: 'server:removed', serverId, targetUserId });
    } else {
      const mem = db.members.find((m) => m.serverId === serverId && m.userId === targetUserId);
      if (mem) mem.isMuted = Boolean(body.muted);
      db.auditLogs.push({
        id: randomId('aud'),
        serverId,
        actorId: user.id,
        targetUserId,
        action: body.muted ? 'MEMBER_MUTED' : 'MEMBER_UNMUTED',
        details: body.muted ? 'Kullanıcı susturuldu' : 'Susturma kaldırıldı',
        createdAt: now,
      });
    }
    db.analyticsEvents.push({
      id: randomId('ana'),
      eventType: 'mod_action',
      userId: user.id,
      serverId,
      channelId: null,
      bytes: 0,
      durationSec: 0,
      createdAt: now,
    });
    saveDb(db);
    emitRealtime({ type: 'server:updated', serverId });
    return { ok: true } as T;
  }

  const unbanMatch = path.match(/^\/api\/servers\/([^/]+)\/moderation\/ban\/([^/]+)$/);
  if (unbanMatch && method === 'DELETE') {
    const [, serverId, targetUserId] = unbanMatch;
    const access = getMemberPermissions(db, serverId, user.id);
    if (!access.isMember || !hasPerm(access.permissions, 'BAN_MEMBERS')) {
      throw new Error('Yasak kaldırma yetkiniz yok.');
    }
    db.bans = db.bans.filter((b) => !(b.serverId === serverId && b.userId === targetUserId));
    saveDb(db);
    return { ok: true } as T;
  }

  // Messages
  const chnMsgsMatch = path.match(/^\/api\/channels\/([^/]+)\/messages$/);
  if (chnMsgsMatch && method === 'GET') {
    const channelId = chnMsgsMatch[1];
    const ch = db.channels.find((c) => c.id === channelId);
    if (!ch) throw new Error('Kanal bulunamadı.');
    const access = getMemberPermissions(db, ch.serverId, user.id);
    if (!access.isMember) throw new Error('Bu kanala erişim yetkiniz yok.');
    const msgs = db.messages
      .filter((m) => m.channelId === channelId)
      .sort((a, b) => a.createdAt - b.createdAt)
      .map((m) => formatMsg(db, m, ch.serverId));
    return { messages: msgs } as T;
  }

  if (path === '/api/dm/threads' && method === 'GET') {
    const threads: DmThread[] = db.users
      .filter((u) => u.id !== user.id)
      .map((u) => ({
        peerId: u.id,
        username: u.username,
        displayName: u.displayName,
        avatarUrl: u.avatarUrl,
        customStatus: u.customStatus,
        statusMode: u.statusMode,
        isOnline: u.isSystem || (onlineUsersSet.has(u.id) && u.statusMode !== 'offline'),
        publicKeyJwk: u.publicKeyJwk,
      }));
    return { threads } as T;
  }

  const dmMsgsMatch = path.match(/^\/api\/dm\/([^/]+)\/messages$/);
  if (dmMsgsMatch && method === 'GET') {
    const peerId = dmMsgsMatch[1];
    const peer = db.users.find((u) => u.id === peerId);
    if (!peer) throw new Error('Kullanıcı bulunamadı.');
    const threadId = [user.id, peerId].sort().join('__');
    const msgs = db.messages
      .filter((m) => m.dmThreadId === threadId)
      .sort((a, b) => a.createdAt - b.createdAt)
      .map((m) => formatMsg(db, m, null));
    return {
      threadId,
      peer: {
        id: peer.id,
        username: peer.username,
        displayName: peer.displayName,
        avatarUrl: peer.avatarUrl,
        publicKeyJwk: peer.publicKeyJwk,
      },
      messages: msgs,
    } as T;
  }

  if (path === '/api/messages' && method === 'POST') {
    const channelId = typeof body.channelId === 'string' && body.channelId ? body.channelId : null;
    const dmPeerId = typeof body.dmPeerId === 'string' && body.dmPeerId ? body.dmPeerId : null;
    const ciphertext = String(body.ciphertext || '');
    const iv = String(body.iv || '');
    if (!ciphertext || !iv || (!channelId && !dmPeerId)) {
      throw new Error('Şifreli mesaj içeriği ve hedef gereklidir.');
    }

    let serverId: string | null = null;
    let dmThreadId: string | null = null;

    if (channelId) {
      const ch = db.channels.find((c) => c.id === channelId);
      if (!ch) throw new Error('Kanal bulunamadı.');
      const access = getMemberPermissions(db, ch.serverId, user.id);
      if (!access.isMember) throw new Error('Bu kanala mesaj gönderme yetkiniz yok.');
      if (access.isMuted) throw new Error('Bu sunucuda susturulduğunuz için mesaj gönderemezsiniz.');
      serverId = ch.serverId;
    } else if (dmPeerId) {
      dmThreadId = [user.id, dmPeerId].sort().join('__');
    }

    const now = Date.now();
    const newMsg: StoredMessage = {
      id: randomId('msg'),
      channelId,
      dmThreadId,
      senderId: user.id,
      ciphertext,
      iv,
      isEncrypted: true,
      attachmentId: typeof body.attachmentId === 'string' ? body.attachmentId : null,
      editedAt: null,
      createdAt: now,
    };
    db.messages.push(newMsg);
    db.analyticsEvents.push({
      id: randomId('ana'),
      eventType: 'message_sent',
      userId: user.id,
      serverId,
      channelId,
      bytes: 0,
      durationSec: 0,
      createdAt: now,
    });

    if (dmPeerId) {
      createNotif(db, dmPeerId, 'dm', `${user.displayName} mesaj gönderdi`, 'Şifreli direkt mesajınızı görüntüleyin.', {
        view: 'dm',
        dmUserId: user.id,
      });
    }

    const formatted = formatMsg(db, newMsg, serverId);
    saveDb(db);
    emitRealtime({ type: 'message:created', message: formatted });
    return { message: formatted } as T;
  }

  const msgMatch = path.match(/^\/api\/messages\/([^/]+)$/);
  if (msgMatch && method === 'PATCH') {
    const messageId = msgMatch[1];
    const msg = db.messages.find((m) => m.id === messageId);
    if (!msg) throw new Error('Mesaj bulunamadı.');
    if (msg.senderId !== user.id) throw new Error('Yalnızca kendi mesajlarınızı düzenleyebilirsiniz.');
    msg.ciphertext = String(body.ciphertext || '');
    msg.iv = String(body.iv || '');
    msg.editedAt = Date.now();
    saveDb(db);
    emitRealtime({
      type: 'message:updated',
      messageId,
      channelId: msg.channelId,
      dmThreadId: msg.dmThreadId,
      ciphertext: msg.ciphertext,
      iv: msg.iv,
      editedAt: msg.editedAt,
    });
    return { ok: true, editedAt: msg.editedAt } as T;
  }

  if (msgMatch && method === 'DELETE') {
    const messageId = msgMatch[1];
    const msg = db.messages.find((m) => m.id === messageId);
    if (!msg) throw new Error('Mesaj bulunamadı.');
    let canDelete = msg.senderId === user.id;
    if (msg.channelId) {
      const ch = db.channels.find((c) => c.id === msg.channelId);
      if (ch) {
        const access = getMemberPermissions(db, ch.serverId, user.id);
        if (access.isMember && hasPerm(access.permissions, 'MANAGE_MESSAGES')) canDelete = true;
      }
    }
    if (!canDelete) throw new Error('Bu mesajı silme yetkiniz yok.');
    db.messages = db.messages.filter((m) => m.id !== messageId);
    saveDb(db);
    emitRealtime({
      type: 'message:deleted',
      messageId,
      channelId: msg.channelId,
      dmThreadId: msg.dmThreadId,
    });
    return { ok: true } as T;
  }

  // Friends
  if (path === '/api/friends' && method === 'GET') {
    const friends: FriendshipItem[] = [];
    const incoming: FriendshipItem[] = [];
    const outgoing: FriendshipItem[] = [];
    const connectedIds = new Set<string>([user.id]);

    for (const f of db.friendships) {
      if (f.status === 'rejected') continue;
      if (f.requesterId !== user.id && f.addresseeId !== user.id) continue;
      const isReq = f.requesterId === user.id;
      const peerId = isReq ? f.addresseeId : f.requesterId;
      const peer = db.users.find((u) => u.id === peerId);
      if (!peer) continue;
      connectedIds.add(peer.id);
      const item: FriendshipItem = {
        friendshipId: f.id,
        status: f.status,
        createdAt: f.createdAt,
        peer: {
          id: peer.id,
          username: peer.username,
          displayName: peer.displayName,
          avatarUrl: peer.avatarUrl,
          customStatus: peer.customStatus,
          statusMode: peer.statusMode,
          publicKeyJwk: peer.publicKeyJwk,
          isOnline: peer.isSystem || (onlineUsersSet.has(peer.id) && peer.statusMode !== 'offline'),
        },
      };
      if (f.status === 'accepted') friends.push(item);
      else if (isReq) outgoing.push(item);
      else incoming.push(item);
    }

    const suggestions = db.users
      .filter((u) => !connectedIds.has(u.id))
      .slice(0, 12)
      .map((u) => ({
        id: u.id,
        username: u.username,
        displayName: u.displayName,
        avatarUrl: u.avatarUrl,
        customStatus: u.customStatus,
      }));

    return { friends, incoming, outgoing, suggestions } as T;
  }

  if (path === '/api/friends/request' && method === 'POST') {
    const uname = String(body.username || '').trim().toLowerCase();
    const target = db.users.find((u) => u.username === uname);
    if (!target) throw new Error('Bu kullanıcı adına sahip biri bulunamadı.');
    if (target.id === user.id) throw new Error('Kendinize istek gönderemezsiniz.');

    const existing = db.friendships.find(
      (f) =>
        (f.requesterId === user.id && f.addresseeId === target.id) ||
        (f.requesterId === target.id && f.addresseeId === user.id)
    );
    if (existing && existing.status === 'accepted') throw new Error('Bu kullanıcıyla zaten arkadaşsınız.');
    if (existing && existing.status === 'pending') throw new Error('Zaten bekleyen bir istek var.');

    const now = Date.now();
    const status = target.isSystem ? 'accepted' : 'pending';
    const fid = existing?.id || randomId('frn');
    if (existing) {
      existing.requesterId = user.id;
      existing.addresseeId = target.id;
      existing.status = status;
      existing.updatedAt = now;
    } else {
      db.friendships.push({
        id: fid,
        requesterId: user.id,
        addresseeId: target.id,
        status,
        createdAt: now,
        updatedAt: now,
      });
    }
    if (status === 'pending') {
      createNotif(db, target.id, 'friend_request', 'Yeni Arkadaşlık İsteği', `${user.displayName} size istek gönderdi.`, {
        view: 'friends',
      });
    }
    saveDb(db);
    emitRealtime({ type: 'friends:updated' });
    return { friendshipId: fid, status } as T;
  }

  const respondFriendMatch = path.match(/^\/api\/friends\/([^/]+)\/respond$/);
  if (respondFriendMatch && method === 'POST') {
    const fid = respondFriendMatch[1];
    const f = db.friendships.find((x) => x.id === fid && x.addresseeId === user.id);
    if (!f) throw new Error('Arkadaşlık isteği bulunamadı.');
    f.status = body.action === 'accept' ? 'accepted' : 'rejected';
    f.updatedAt = Date.now();
    if (body.action === 'accept') {
      createNotif(db, f.requesterId, 'friend_accepted', 'İstek Kabul Edildi', `${user.displayName} isteğinizi kabul etti.`, {
        view: 'friends',
      });
    }
    saveDb(db);
    emitRealtime({ type: 'friends:updated' });
    return { ok: true, status: f.status } as T;
  }

  const delFriendMatch = path.match(/^\/api\/friends\/([^/]+)$/);
  if (delFriendMatch && method === 'DELETE') {
    const fid = delFriendMatch[1];
    db.friendships = db.friendships.filter((x) => x.id !== fid);
    saveDb(db);
    emitRealtime({ type: 'friends:updated' });
    return { ok: true } as T;
  }

  // Notifications
  if (path === '/api/notifications' && method === 'GET') {
    const list = db.notifications
      .filter((n) => n.userId === user.id)
      .slice(0, 50)
      .map(({ userId: _u, ...rest }) => rest);
    return { notifications: list } as T;
  }

  if (path === '/api/notifications/read-all' && method === 'POST') {
    for (const n of db.notifications) {
      if (n.userId === user.id) n.isRead = true;
    }
    saveDb(db);
    return { ok: true } as T;
  }

  const readNotifMatch = path.match(/^\/api\/notifications\/([^/]+)\/read$/);
  if (readNotifMatch && method === 'PATCH') {
    const nid = readNotifMatch[1];
    const n = db.notifications.find((x) => x.id === nid && x.userId === user.id);
    if (n) n.isRead = true;
    saveDb(db);
    return { ok: true } as T;
  }

  if (path === '/api/notifications' && method === 'DELETE') {
    db.notifications = db.notifications.filter((n) => n.userId !== user.id);
    saveDb(db);
    return { ok: true } as T;
  }

  // Analytics
  if (path === '/api/analytics' && method === 'GET') {
    const daysParam = Number(parsedUrl.searchParams.get('days')) === 30 ? 30 : 7;
    const now = Date.now();
    const dayMs = 86_400_000;
    const startTs = now - daysParam * dayMs;
    const events = db.analyticsEvents.filter((e) => e.createdAt >= startTs);

    let totalMessages = 0;
    let totalFiles = 0;
    let totalFileBytes = 0;
    let totalVoiceSec = 0;
    let totalModActions = 0;
    const activeSet = new Set<string>();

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

    const hourlyActivity = Array.from({ length: 24 }, (_, h) => ({
      hour: `${String(h).padStart(2, '0')}:00`,
      count: 0,
    }));

    const chMap = new Map<string, { messages: number; files: number; voiceMinutes: number }>();
    const userMap = new Map<string, { messages: number; files: number; bytes: number; voiceMinutes: number }>();

    for (const ev of events) {
      activeSet.add(ev.userId);
      if (ev.eventType === 'message_sent') totalMessages += 1;
      if (ev.eventType === 'file_uploaded') {
        totalFiles += 1;
        totalFileBytes += ev.bytes;
      }
      if (ev.eventType === 'voice_joined' || ev.eventType === 'voice_call') {
        totalVoiceSec += ev.durationSec;
      }
      if (ev.eventType === 'mod_action') totalModActions += 1;

      const d = new Date(ev.createdAt);
      const iso = d.toISOString().slice(0, 10);
      const bucket = dailyMap.get(iso);
      if (bucket) {
        bucket.users.add(ev.userId);
        if (ev.eventType === 'message_sent') bucket.messages += 1;
        if (ev.eventType === 'file_uploaded') bucket.files += 1;
        if (ev.eventType === 'voice_joined' || ev.eventType === 'voice_call') {
          bucket.voiceMinutes += Math.round(ev.durationSec / 60);
        }
      }

      hourlyActivity[d.getHours()].count += 1;

      if (ev.channelId) {
        const cur = chMap.get(ev.channelId) || { messages: 0, files: 0, voiceMinutes: 0 };
        if (ev.eventType === 'message_sent') cur.messages += 1;
        if (ev.eventType === 'file_uploaded') cur.files += 1;
        if (ev.eventType === 'voice_joined') cur.voiceMinutes += Math.round(ev.durationSec / 60);
        chMap.set(ev.channelId, cur);
      }

      const uCur = userMap.get(ev.userId) || { messages: 0, files: 0, bytes: 0, voiceMinutes: 0 };
      if (ev.eventType === 'message_sent') uCur.messages += 1;
      if (ev.eventType === 'file_uploaded') {
        uCur.files += 1;
        uCur.bytes += ev.bytes;
      }
      if (ev.eventType === 'voice_joined' || ev.eventType === 'voice_call') {
        uCur.voiceMinutes += Math.round(ev.durationSec / 60);
      }
      userMap.set(ev.userId, uCur);
    }

    const channelBreakdown = Array.from(chMap.entries())
      .map(([cid, stats]) => {
        const ch = db.channels.find((c) => c.id === cid);
        const srv = ch ? db.servers.find((s) => s.id === ch.serverId) : null;
        return {
          channelId: cid,
          channelName: ch?.name ?? 'kanal',
          serverName: srv?.name ?? 'Sunucu',
          ...stats,
        };
      })
      .sort((a, b) => b.messages + b.voiceMinutes - (a.messages + a.voiceMinutes))
      .slice(0, 8);

    const topContributors = Array.from(userMap.entries())
      .map(([uid, stats]) => {
        const u = db.users.find((x) => x.id === uid);
        return {
          userId: uid,
          username: u?.username ?? 'kullanici',
          displayName: u?.displayName ?? 'Kullanıcı',
          avatarUrl: u?.avatarUrl ?? null,
          ...stats,
        };
      })
      .sort((a, b) => b.messages - a.messages)
      .slice(0, 10);

    const result: AnalyticsData = {
      rangeDays: daysParam,
      summary: {
        totalMessages,
        totalFiles,
        totalFileBytes,
        totalVoiceMinutes: Math.round(totalVoiceSec / 60),
        totalModActions,
        activeUsers: activeSet.size,
        totalRegisteredUsers: db.users.length,
        totalServers: db.servers.length,
        onlineNow: Math.max(onlineUsersSet.size, 1),
      },
      dailySeries: Array.from(dailyMap.values()).map((d) => ({
        date: d.date,
        label: d.label,
        messages: d.messages,
        files: d.files,
        voiceMinutes: d.voiceMinutes,
        activeUsers: d.users.size,
      })),
      hourlyActivity,
      channelBreakdown,
      topContributors,
    };
    return result as T;
  }

  throw new Error(`Bilinmeyen uç nokta: ${path}`);
}

export async function uploadFileLocal(
  file: File,
  opts: { isAvatar?: boolean; serverId?: string; channelId?: string },
  token: string | null,
  onProgress?: (pct: number) => void
): Promise<FileAttachment & { avatarUrl?: string }> {
  const db = await ensureSeeded();
  const user = requireUser(db, token);
  if (opts.isAvatar && !file.type.startsWith('image/')) {
    throw new Error('Profil fotoğrafı için yalnızca görsel dosyaları yüklenebilir.');
  }

  onProgress?.(25);
  const fileId = randomId('fil');
  await saveFileBlobToIdb(fileId, file);
  onProgress?.(80);

  let avatarUrl: string | undefined;
  if (opts.isAvatar) {
    avatarUrl = await new Promise<string>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.readAsDataURL(file);
    });
  }

  const now = Date.now();
  db.files.push({
    id: fileId,
    uploaderId: user.id,
    originalName: file.name,
    mimeType: file.type || 'application/octet-stream',
    sizeBytes: file.size,
    isAvatar: Boolean(opts.isAvatar),
    dataUrl: avatarUrl,
    createdAt: now,
  });

  if (!opts.isAvatar) {
    db.analyticsEvents.push({
      id: randomId('ana'),
      eventType: 'file_uploaded',
      userId: user.id,
      serverId: opts.serverId ?? null,
      channelId: opts.channelId ?? null,
      bytes: file.size,
      durationSec: 0,
      createdAt: now,
    });
  }

  saveDb(db);
  onProgress?.(100);

  return {
    id: fileId,
    originalName: file.name,
    mimeType: file.type || 'application/octet-stream',
    sizeBytes: file.size,
    avatarUrl,
  };
}
