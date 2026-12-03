import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  Ban,
  Camera,
  Check,
  Hash,
  KeyRound,
  LogOut,
  Moon,
  Plus,
  Shield,
  Sun,
  Trash2,
  UserX,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { apiFetch, uploadFileWithProgress } from '../lib/api';
import { downloadProjectZip } from '../lib/downloadZip';
import { formatDateTime } from '../lib/format';
import type {
  AuditLogEntry,
  BannedMember,
  DiscoverServer,
  ServerItem,
  ServerMember,
  UserProfile,
} from '../types';
import { Avatar } from './Avatar';

const PERMISSION_LABELS: { key: string; label: string }[] = [
  { key: 'ADMINISTRATOR', label: 'Tam Yönetici' },
  { key: 'MANAGE_CHANNELS', label: 'Kanal Oluştur / Sil' },
  { key: 'MANAGE_ROLES', label: 'Rol ve Yetki Yönetimi' },
  { key: 'MANAGE_MESSAGES', label: 'Mesajları Yönet / Sil' },
  { key: 'KICK_MEMBERS', label: 'Üyeleri At' },
  { key: 'BAN_MEMBERS', label: 'Üyeleri Yasakla' },
  { key: 'MUTE_MEMBERS', label: 'Üyeleri Sustur' },
  { key: 'SEND_MESSAGES', label: 'Mesaj Gönder' },
];

// 1. Profile & Settings Modal (with Avatar Upload & Dark/Light Mode)
interface ProfileSettingsModalProps {
  open: boolean;
  user: UserProfile;
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
  onClose: () => void;
  onUpdated: (user: UserProfile) => void;
  onLogout: () => void;
}

export function ProfileSettingsModal({
  open,
  user,
  theme,
  onToggleTheme,
  onClose,
  onUpdated,
  onLogout,
}: ProfileSettingsModalProps) {
  const [displayName, setDisplayName] = useState(user.displayName);
  const [bio, setBio] = useState(user.bio);
  const [customStatus, setCustomStatus] = useState(user.customStatus);
  const [statusMode, setStatusMode] = useState(user.statusMode);
  const [avatarUrl, setAvatarUrl] = useState<string | null>(user.avatarUrl);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState(false);
  const fileRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) {
      setDisplayName(user.displayName);
      setBio(user.bio);
      setCustomStatus(user.customStatus);
      setStatusMode(user.statusMode);
      setAvatarUrl(user.avatarUrl);
      setError(null);
      setSavedNotice(false);
    }
  }, [open, user]);

  if (!open) return null;

  async function handleAvatarFile(file: File) {
    setError(null);
    setUploadingAvatar(true);
    try {
      const res = await uploadFileWithProgress(file, { isAvatar: true });
      if (res.avatarUrl) setAvatarUrl(res.avatarUrl);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Avatar yüklenemedi.');
    } finally {
      setUploadingAvatar(false);
    }
  }

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const data = await apiFetch<{ user: UserProfile }>('/api/profile', {
        method: 'PATCH',
        body: JSON.stringify({
          displayName,
          bio,
          customStatus,
          statusMode,
          theme,
          avatarUrl,
        }),
      });
      onUpdated(data.user);
      setSavedNotice(true);
      setTimeout(() => setSavedNotice(false), 2000);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Profil güncellenemedi.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="w-full max-w-xl rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#11141C] shadow-2xl overflow-hidden max-h-[90vh] flex flex-col">
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 dark:border-slate-800">
          <div>
            <h2 className="font-display font-semibold text-base text-slate-900 dark:text-white">
              Profil Düzenle ve Ayarlar
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              @{user.username} · {user.email}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSave} className="p-6 space-y-5 overflow-y-auto">
          {/* Avatar Upload Section */}
          <div className="flex flex-col sm:flex-row sm:items-center gap-4 pb-5 border-b border-slate-200 dark:border-slate-800">
            <div className="relative w-20 h-20 shrink-0">
              <Avatar src={avatarUrl} name={displayName || user.username} size="xl" />
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                disabled={uploadingAvatar}
                title="Profil Fotoğrafı Yükle"
                className="absolute bottom-0 right-0 p-1.5 rounded-full bg-indigo-600 hover:bg-indigo-700 text-white shadow-md border-2 border-white dark:border-[#11141C]"
              >
                <Camera className="w-3.5 h-3.5" />
              </button>
              <input
                ref={fileRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) handleAvatarFile(f);
                  e.target.value = '';
                }}
              />
            </div>

            <div className="space-y-2 flex-1">
              <p className="text-sm font-semibold text-slate-900 dark:text-white">Profil Fotoğrafı</p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Cihazınızdan yeni bir avatar yükleyin veya varsayılan baş harf rozetini kullanın.
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={uploadingAvatar}
                  onClick={() => fileRef.current?.click()}
                  className="px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-200 transition-colors"
                >
                  {uploadingAvatar ? 'Yükleniyor...' : 'Fotoğraf Yükle'}
                </button>
                {avatarUrl && (
                  <button
                    type="button"
                    onClick={() => setAvatarUrl(null)}
                    className="px-3 py-1.5 rounded-lg text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-500/10"
                  >
                    Kaldır
                  </button>
                )}
              </div>
            </div>
          </div>

          {error && (
            <div className="px-3.5 py-2.5 rounded-lg bg-rose-500/10 border border-rose-500/30 text-xs text-rose-500">
              {error}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Görünen Ad
              </label>
              <input
                type="text"
                required
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0D12] text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Çevrimiçi Durumu
              </label>
              <select
                value={statusMode}
                onChange={(e) => setStatusMode(e.target.value as UserProfile['statusMode'])}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0D12] text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
              >
                <option value="online">Çevrimiçi</option>
                <option value="idle">Boşta</option>
                <option value="dnd">Rahatsız Etmeyin</option>
                <option value="offline">Görünmez</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              Durum Mesajı
            </label>
            <input
              type="text"
              value={customStatus}
              onChange={(e) => setCustomStatus(e.target.value)}
              placeholder="Ne üzerinde çalışıyorsunuz?"
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0D12] text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              Hakkımda
            </label>
            <textarea
              rows={2}
              value={bio}
              onChange={(e) => setBio(e.target.value)}
              placeholder="Kendinizden kısaca bahsedin..."
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0D12] text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500 resize-none"
            />
          </div>

          {/* Theme & Appearance */}
          <div className="flex items-center justify-between p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0D12]">
            <div>
              <p className="text-xs font-semibold text-slate-900 dark:text-white">Görünüm Teması</p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Şu an: {theme === 'dark' ? 'Karanlık Mod' : 'Aydınlık Mod'}
              </p>
            </div>
            <button
              type="button"
              onClick={onToggleTheme}
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#161A24] text-xs font-semibold text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              {theme === 'dark' ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4 text-indigo-600" />}
              <span>{theme === 'dark' ? 'Aydınlık Moda Geç' : 'Karanlık Moda Geç'}</span>
            </button>
          </div>

          <div className="flex items-center justify-between p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0D12]">
            <div>
              <p className="text-xs font-semibold text-slate-900 dark:text-white">Hazır Statik Web Sitesi</p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Kurulumsuz açılan HTML sitesini ZIP (trdiscord-site.zip) olarak indirin
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                downloadProjectZip().catch((err) => {
                  setError(err instanceof Error ? err.message : 'ZIP arşivi indirilemedi.');
                });
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#161A24] text-xs font-semibold text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              <span>Siteyi İndir (.zip)</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={onLogout}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-rose-500/30 text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 text-xs font-semibold"
            >
              <LogOut className="w-4 h-4" />
              <span>Oturumu Kapat</span>
            </button>

            <div className="flex items-center gap-2">
              {savedNotice && (
                <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-600 dark:text-emerald-400">
                  <Check className="w-3.5 h-3.5" />
                  <span>Kaydedildi</span>
                </span>
              )}
              <button
                type="submit"
                disabled={saving}
                className="px-5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-semibold transition-colors"
              >
                {saving ? 'Kaydediliyor...' : 'Değişiklikleri Kaydet'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}

// 2. Create / Join Server Modal
interface ServerCreateJoinModalProps {
  open: boolean;
  onClose: () => void;
  onCreatedOrJoined: (serverId: string, defaultChannelId?: string) => Promise<void>;
}

export function ServerCreateJoinModal({
  open,
  onClose,
  onCreatedOrJoined,
}: ServerCreateJoinModalProps) {
  const [tab, setTab] = useState<'create' | 'join'>('create');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [inviteCode, setInviteCode] = useState('');
  const [discoverList, setDiscoverList] = useState<DiscoverServer[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) {
      setError(null);
      apiFetch<{ servers: DiscoverServer[] }>('/api/servers/discover')
        .then((d) => setDiscoverList(d.servers))
        .catch(() => {});
    }
  }, [open]);

  if (!open) return null;

  async function handleCreate(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const res = await apiFetch<{ serverId: string; defaultChannelId: string }>('/api/servers', {
        method: 'POST',
        body: JSON.stringify({ name, description }),
      });
      setName('');
      setDescription('');
      await onCreatedOrJoined(res.serverId, res.defaultChannelId);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sunucu oluşturulamadı.');
    } finally {
      setBusy(false);
    }
  }

  async function handleJoin(payload: { inviteCode?: string; serverId?: string }) {
    setBusy(true);
    setError(null);
    try {
      const res = await apiFetch<{ serverId: string }>('/api/servers/join', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setInviteCode('');
      await onCreatedOrJoined(res.serverId);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sunucuya katılınamadı.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#11141C] shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 dark:border-slate-800">
          <h2 className="font-display font-semibold text-base text-slate-900 dark:text-white">
            Sunucu Oluştur veya Katıl
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5">
          <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-[#0B0D12] mb-5">
            <button
              type="button"
              onClick={() => {
                setTab('create');
                setError(null);
              }}
              className={`flex-1 py-1.5 rounded-md text-xs font-semibold transition-colors ${
                tab === 'create'
                  ? 'bg-white dark:bg-[#1B202C] text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              Yeni Sunucu Kur
            </button>
            <button
              type="button"
              onClick={() => {
                setTab('join');
                setError(null);
              }}
              className={`flex-1 py-1.5 rounded-md text-xs font-semibold transition-colors ${
                tab === 'join'
                  ? 'bg-white dark:bg-[#1B202C] text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              Sunucuya Katıl
            </button>
          </div>

          {error && (
            <div className="mb-4 px-3 py-2 rounded-lg bg-rose-500/10 border border-rose-500/30 text-xs text-rose-500">
              {error}
            </div>
          )}

          {tab === 'create' ? (
            <form onSubmit={handleCreate} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Sunucu Adı
                </label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Örn: İstanbul Geliştiriciler"
                  className="w-full px-3.5 py-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0D12] text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Açıklama
                </label>
                <textarea
                  rows={2}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Topluluğunuzun amacını yazın..."
                  className="w-full px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0D12] text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500 resize-none"
                />
              </div>
              <button
                type="submit"
                disabled={busy}
                className="w-full py-2.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-semibold"
              >
                {busy ? 'Oluşturuluyor...' : 'Sunucuyu Oluştur'}
              </button>
            </form>
          ) : (
            <div className="space-y-4">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (inviteCode.trim()) handleJoin({ inviteCode: inviteCode.trim() });
                }}
                className="flex gap-2"
              >
                <input
                  type="text"
                  value={inviteCode}
                  onChange={(e) => setInviteCode(e.target.value)}
                  placeholder="Davet kodu (Örn: TRYAZILIM)"
                  className="flex-1 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0D12] text-sm uppercase focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
                <button
                  type="submit"
                  disabled={busy || !inviteCode.trim()}
                  className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-semibold"
                >
                  Katıl
                </button>
              </form>

              {discoverList.length > 0 && (
                <div className="space-y-2 max-h-52 overflow-y-auto">
                  <p className="text-xs font-medium text-slate-500">Herkese Açık Sunucular</p>
                  {discoverList.map((s) => (
                    <div
                      key={s.id}
                      className="flex items-center justify-between gap-3 p-3 rounded-xl border border-slate-200 dark:border-slate-800"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                          {s.name}
                        </p>
                        <p className="text-[11px] text-slate-500 truncate">{s.memberCount} üye</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleJoin({ serverId: s.id })}
                        className="px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-slate-200 hover:bg-indigo-600 hover:text-white transition-colors"
                      >
                        Katıl
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// 3. Create Channel Modal
interface ChannelCreateModalProps {
  open: boolean;
  serverId: string;
  initialType: 'text' | 'voice';
  onClose: () => void;
  onCreated: (channelId: string) => Promise<void>;
}

export function ChannelCreateModal({
  open,
  serverId,
  initialType,
  onClose,
  onCreated,
}: ChannelCreateModalProps) {
  const [type, setType] = useState<'text' | 'voice'>(initialType);
  const [name, setName] = useState('');
  const [topic, setTopic] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setType(initialType);
      setName('');
      setTopic('');
      setError(null);
    }
  }, [open, initialType]);

  if (!open) return null;

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const res = await apiFetch<{ channel: { id: string } }>(`/api/servers/${serverId}/channels`, {
        method: 'POST',
        body: JSON.stringify({ name, type, topic }),
      });
      await onCreated(res.channel.id);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Kanal oluşturulamadı.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#11141C] shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 dark:border-slate-800">
          <h2 className="font-display font-semibold text-base text-slate-900 dark:text-white">
            Yeni Kanal Oluştur
          </h2>
          <button type="button" onClick={onClose} className="p-1.5 text-slate-500">
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          {error && (
            <div className="px-3 py-2 rounded-lg bg-rose-500/10 border border-rose-500/30 text-xs text-rose-500">
              {error}
            </div>
          )}

          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => setType('text')}
              className={`flex items-center gap-2 p-3 rounded-xl border text-left transition-colors ${
                type === 'text'
                  ? 'border-indigo-500 bg-indigo-500/10 text-indigo-600 dark:text-indigo-400'
                  : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400'
              }`}
            >
              <Hash className="w-4 h-4 shrink-0" />
              <div>
                <p className="text-xs font-semibold">Yazılı Kanal</p>
                <p className="text-[11px] opacity-80">Metin & dosya</p>
              </div>
            </button>
            <button
              type="button"
              onClick={() => setType('voice')}
              className={`flex items-center gap-2 p-3 rounded-xl border text-left transition-colors ${
                type === 'voice'
                  ? 'border-indigo-500 bg-indigo-500/10 text-indigo-600 dark:text-indigo-400'
                  : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400'
              }`}
            >
              <Volume2 className="w-4 h-4 shrink-0" />
              <div>
                <p className="text-xs font-semibold">Sesli Kanal</p>
                <p className="text-[11px] opacity-80">Canlı ses odası</p>
              </div>
            </button>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              Kanal Adı
            </label>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={type === 'text' ? 'proje-tartisma' : 'Toplantı Odası'}
              className="w-full px-3.5 py-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0D12] text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              Kanal Konusu (İsteğe Bağlı)
            </label>
            <input
              type="text"
              value={topic}
              onChange={(e) => setTopic(e.target.value)}
              placeholder="Kanalın kullanım amacı"
              className="w-full px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0D12] text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>

          <button
            type="submit"
            disabled={busy}
            className="w-full py-2.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-semibold"
          >
            {busy ? 'Oluşturuluyor...' : 'Kanalı Oluştur'}
          </button>
        </form>
      </div>
    </div>
  );
}

// 4. Role Management & Moderation Center Modal
interface ServerAdminModalProps {
  open: boolean;
  server: ServerItem;
  members: ServerMember[];
  currentUserId: string;
  onClose: () => void;
  onRefresh: () => Promise<void>;
}

export function ServerAdminModal({
  open,
  server,
  members,
  currentUserId,
  onClose,
  onRefresh,
}: ServerAdminModalProps) {
  const [tab, setTab] = useState<'roles' | 'moderation' | 'audit'>('roles');
  const [newRoleName, setNewRoleName] = useState('');
  const [newRoleColor, setNewRoleColor] = useState('#6366F1');
  const [newRolePerms, setNewRolePerms] = useState<string[]>(['SEND_MESSAGES', 'MANAGE_MESSAGES']);
  const [bans, setBans] = useState<BannedMember[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [modReason, setModReason] = useState('');
  const [error, setError] = useState<string | null>(null);

  const perms = server.myRole.permissions;
  const canManageRoles = perms.includes('ADMINISTRATOR') || perms.includes('MANAGE_ROLES');
  const canKick = perms.includes('ADMINISTRATOR') || perms.includes('KICK_MEMBERS');
  const canBan = perms.includes('ADMINISTRATOR') || perms.includes('BAN_MEMBERS');
  const canMute = perms.includes('ADMINISTRATOR') || perms.includes('MUTE_MEMBERS');

  async function loadModerationOverview() {
    try {
      const res = await apiFetch<{ bans: BannedMember[]; auditLogs: AuditLogEntry[] }>(
        `/api/servers/${server.id}/moderation/overview`
      );
      setBans(res.bans);
      setAuditLogs(res.auditLogs);
    } catch {
      // Ignore if user only has role view
    }
  }

  useEffect(() => {
    if (open) {
      setError(null);
      loadModerationOverview();
    }
  }, [open, server.id]);

  if (!open) return null;

  async function handleCreateRole(e: FormEvent) {
    e.preventDefault();
    if (!newRoleName.trim()) return;
    setError(null);
    try {
      await apiFetch(`/api/servers/${server.id}/roles`, {
        method: 'POST',
        body: JSON.stringify({
          name: newRoleName,
          color: newRoleColor,
          permissions: newRolePerms,
        }),
      });
      setNewRoleName('');
      await onRefresh();
      await loadModerationOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Rol oluşturulamadı.');
    }
  }

  async function handleAssignRole(targetUserId: string, roleId: string) {
    setError(null);
    try {
      await apiFetch(`/api/servers/${server.id}/members/${targetUserId}/role`, {
        method: 'PATCH',
        body: JSON.stringify({ roleId }),
      });
      await onRefresh();
      await loadModerationOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Rol atanamadı.');
    }
  }

  async function handleDeleteRole(roleId: string) {
    setError(null);
    try {
      await apiFetch(`/api/servers/${server.id}/roles/${roleId}`, { method: 'DELETE' });
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Rol silinemedi.');
    }
  }

  async function handleModAction(
    action: 'kick' | 'ban' | 'mute',
    targetUserId: string,
    mutedVal?: boolean
  ) {
    setError(null);
    try {
      await apiFetch(`/api/servers/${server.id}/moderation/${action}`, {
        method: 'POST',
        body: JSON.stringify({
          targetUserId,
          reason: modReason.trim() || 'Moderatör işlemi',
          muted: mutedVal,
        }),
      });
      setModReason('');
      await onRefresh();
      await loadModerationOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Moderasyon işlemi başarısız.');
    }
  }

  async function handleUnban(targetUserId: string) {
    setError(null);
    try {
      await apiFetch(`/api/servers/${server.id}/moderation/ban/${targetUserId}`, {
        method: 'DELETE',
      });
      await loadModerationOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Yasak kaldırılamadı.');
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="w-full max-w-4xl rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#11141C] shadow-2xl overflow-hidden max-h-[90vh] flex flex-col">
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 dark:border-slate-800">
          <div>
            <h2 className="font-display font-semibold text-base text-slate-900 dark:text-white">
              {server.name} · Rol Yönetimi ve Moderasyon Merkezi
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Davet Kodu: <span className="font-mono font-semibold">{server.inviteCode}</span>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-6 pt-3 border-b border-slate-200 dark:border-slate-800 flex items-center gap-4">
          <button
            type="button"
            onClick={() => setTab('roles')}
            className={`pb-3 text-xs font-semibold border-b-2 transition-colors whitespace-nowrap ${
              tab === 'roles'
                ? 'border-indigo-500 text-indigo-600 dark:text-indigo-400'
                : 'border-transparent text-slate-500 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            Roller ve Yetkiler ({server.roles.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('moderation')}
            className={`pb-3 text-xs font-semibold border-b-2 transition-colors whitespace-nowrap ${
              tab === 'moderation'
                ? 'border-indigo-500 text-indigo-600 dark:text-indigo-400'
                : 'border-transparent text-slate-500 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            Moderasyon Araçları ({members.length} Üye)
          </button>
          <button
            type="button"
            onClick={() => setTab('audit')}
            className={`pb-3 text-xs font-semibold border-b-2 transition-colors whitespace-nowrap ${
              tab === 'audit'
                ? 'border-indigo-500 text-indigo-600 dark:text-indigo-400'
                : 'border-transparent text-slate-500 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            Denetim Kaydı ({auditLogs.length})
          </button>
        </div>

        <div className="p-6 overflow-y-auto flex-1 space-y-6">
          {error && (
            <div className="px-3.5 py-2.5 rounded-lg bg-rose-500/10 border border-rose-500/30 text-xs text-rose-500">
              {error}
            </div>
          )}

          {tab === 'roles' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              <div className="lg:col-span-7 space-y-4">
                <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                  Mevcut Sunucu Rolleri
                </h3>
                <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                  {server.roles.map((r) => (
                    <div key={r.id} className="p-3.5 flex items-start justify-between gap-3">
                      <div>
                        <div className="flex items-center gap-2">
                          <span
                            className="w-2.5 h-2.5 rounded-full shrink-0"
                            style={{ backgroundColor: r.color }}
                          />
                          <span className="text-sm font-semibold text-slate-900 dark:text-white">
                            {r.name}
                          </span>
                          {r.isDefault && (
                            <span className="text-[11px] text-slate-400">· Varsayılan</span>
                          )}
                        </div>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                          {r.permissions
                            .map((p) => PERMISSION_LABELS.find((l) => l.key === p)?.label || p)
                            .join(' · ')}
                        </p>
                      </div>
                      {canManageRoles && !r.isDefault && r.name !== 'Kurucu' && (
                        <button
                          type="button"
                          onClick={() => handleDeleteRole(r.id)}
                          title="Rolü Sil"
                          className="p-1.5 text-slate-400 hover:text-rose-500"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>

              <div className="lg:col-span-5">
                {canManageRoles ? (
                  <form
                    onSubmit={handleCreateRole}
                    className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0D12] space-y-3.5"
                  >
                    <h3 className="text-xs font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                      <KeyRound className="w-3.5 h-3.5 text-indigo-500" />
                      <span>Yeni Rol Oluştur</span>
                    </h3>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        required
                        value={newRoleName}
                        onChange={(e) => setNewRoleName(e.target.value)}
                        placeholder="Rol adı (Örn: Editör)"
                        className="flex-1 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#11141C] text-xs"
                      />
                      <input
                        type="color"
                        value={newRoleColor}
                        onChange={(e) => setNewRoleColor(e.target.value)}
                        className="w-10 h-9 rounded-lg border border-slate-200 dark:border-slate-800 cursor-pointer bg-transparent"
                      />
                    </div>
                    <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
                      {PERMISSION_LABELS.map((p) => (
                        <label
                          key={p.key}
                          className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer"
                        >
                          <input
                            type="checkbox"
                            checked={newRolePerms.includes(p.key)}
                            onChange={(e) => {
                              if (e.target.checked) {
                                setNewRolePerms((prev) => [...prev, p.key]);
                              } else {
                                setNewRolePerms((prev) => prev.filter((x) => x !== p.key));
                              }
                            }}
                            className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                          />
                          <span>{p.label}</span>
                        </label>
                      ))}
                    </div>
                    <button
                      type="submit"
                      className="w-full inline-flex items-center justify-center gap-1.5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Rolü Ekle</span>
                    </button>
                  </form>
                ) : (
                  <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 text-xs text-slate-500">
                    Yeni rol oluşturmak için <span className="font-semibold">Rol ve Yetki Yönetimi</span> iznine sahip olmanız gerekir.
                  </div>
                )}
              </div>
            </div>
          )}

          {tab === 'moderation' && (
            <div className="space-y-6">
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                  İşlem Gerekçesi (Atma / Yasaklama işlemleri için denetim kaydına yazılır)
                </label>
                <input
                  type="text"
                  value={modReason}
                  onChange={(e) => setModReason(e.target.value)}
                  placeholder="Örn: Spam veya topluluk kuralı ihlali"
                  className="w-full max-w-md px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0D12] text-xs"
                />
              </div>

              <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                {members.map((m) => {
                  const isOwner = m.id === server.ownerId;
                  const isSelf = m.id === currentUserId;
                  return (
                    <div
                      key={m.id}
                      className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <Avatar src={m.avatarUrl} name={m.displayName} size="sm" />
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span
                              className="text-sm font-semibold truncate"
                              style={{ color: m.roleColor }}
                            >
                              {m.displayName}
                            </span>
                            {m.isMuted && (
                              <span className="text-[11px] font-medium text-rose-500">· Susturulmuş</span>
                            )}
                          </div>
                          <p className="text-xs text-slate-500 truncate">
                            @{m.username} · {m.roleName}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 flex-wrap">
                        {canManageRoles && !isOwner && (
                          <select
                            value={m.roleId}
                            onChange={(e) => handleAssignRole(m.id, e.target.value)}
                            className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0D12] text-xs"
                          >
                            {server.roles.map((r) => (
                              <option key={r.id} value={r.id}>
                                {r.name}
                              </option>
                            ))}
                          </select>
                        )}

                        {canMute && !isOwner && !isSelf && (
                          <button
                            type="button"
                            onClick={() => handleModAction('mute', m.id, !m.isMuted)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800"
                          >
                            <VolumeX className="w-3.5 h-3.5" />
                            <span>{m.isMuted ? 'Susturmayı Kaldır' : 'Sustur'}</span>
                          </button>
                        )}

                        {canKick && !isOwner && !isSelf && (
                          <button
                            type="button"
                            onClick={() => handleModAction('kick', m.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-amber-500/30 text-amber-600 dark:text-amber-400 hover:bg-amber-500/10 text-xs font-medium"
                          >
                            <UserX className="w-3.5 h-3.5" />
                            <span>At</span>
                          </button>
                        )}

                        {canBan && !isOwner && !isSelf && (
                          <button
                            type="button"
                            onClick={() => handleModAction('ban', m.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-rose-500/30 text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 text-xs font-medium"
                          >
                            <Ban className="w-3.5 h-3.5" />
                            <span>Yasakla</span>
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              {bans.length > 0 && (
                <div>
                  <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400 mb-2.5">
                    Yasaklı Kullanıcılar ({bans.length})
                  </h3>
                  <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                    {bans.map((b) => (
                      <div key={b.userId} className="flex items-center justify-between gap-3 px-4 py-3">
                        <div>
                          <p className="text-xs font-semibold text-slate-900 dark:text-white">
                            {b.displayName} (@{b.username})
                          </p>
                          <p className="text-[11px] text-slate-500">Gerekçe: {b.reason}</p>
                        </div>
                        {canBan && (
                          <button
                            type="button"
                            onClick={() => handleUnban(b.userId)}
                            className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:bg-slate-100 dark:hover:bg-slate-800"
                          >
                            Yasağı Kaldır
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {tab === 'audit' && (
            <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
              {auditLogs.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-500">
                  <Shield className="w-6 h-6 mx-auto mb-2 opacity-40" />
                  Henüz denetim kaydı bulunmuyor.
                </div>
              ) : (
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 dark:bg-[#0B0D12] border-b border-slate-200 dark:border-slate-800 text-slate-500">
                    <tr>
                      <th className="py-2.5 px-4 font-semibold">Yetkili</th>
                      <th className="py-2.5 px-4 font-semibold">İşlem</th>
                      <th className="py-2.5 px-4 font-semibold">Detay</th>
                      <th className="py-2.5 px-4 font-semibold text-right">Tarih</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                    {auditLogs.map((log) => (
                      <tr key={log.id}>
                        <td className="py-2.5 px-4 font-medium text-slate-900 dark:text-white">
                          {log.actorName}
                        </td>
                        <td className="py-2.5 px-4 font-mono text-[11px] text-indigo-600 dark:text-indigo-400">
                          {log.action}
                        </td>
                        <td className="py-2.5 px-4 text-slate-600 dark:text-slate-400">
                          {log.details}
                          {log.targetName ? ` · Hedef: ${log.targetName}` : ''}
                        </td>
                        <td className="py-2.5 px-4 text-right text-slate-500 font-mono tabular-nums whitespace-nowrap">
                          {formatDateTime(log.createdAt)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
