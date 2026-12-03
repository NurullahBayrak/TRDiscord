import { useState, type FormEvent } from 'react';
import {
  Bell,
  Check,
  Menu,
  MessageSquare,
  PhoneCall,
  UserCheck,
  UserMinus,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import type { FriendshipItem } from '../types';
import { Avatar } from './Avatar';

interface SuggestedUser {
  id: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
  customStatus: string;
}

interface FriendsViewProps {
  friends: FriendshipItem[];
  incoming: FriendshipItem[];
  outgoing: FriendshipItem[];
  suggestions: SuggestedUser[];
  unreadNotifications: number;
  onToggleMobileNav: () => void;
  onToggleNotifications: () => void;
  onSendRequest: (username: string) => Promise<void>;
  onRespondRequest: (friendshipId: string, action: 'accept' | 'reject') => Promise<void>;
  onRemoveFriend: (friendshipId: string) => Promise<void>;
  onOpenDm: (peerId: string) => void;
  onStartCall: (peerId: string, displayName: string, avatarUrl: string | null) => void;
}

export function FriendsView({
  friends,
  incoming,
  outgoing,
  suggestions,
  unreadNotifications,
  onToggleMobileNav,
  onToggleNotifications,
  onSendRequest,
  onRespondRequest,
  onRemoveFriend,
  onOpenDm,
  onStartCall,
}: FriendsViewProps) {
  const [tab, setTab] = useState<'online' | 'all' | 'pending' | 'add'>('all');
  const [targetUsername, setTargetUsername] = useState('');
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const onlineFriends = friends.filter((f) => f.peer.isOnline);
  const pendingCount = incoming.length + outgoing.length;

  async function handleAddSubmit(e: FormEvent) {
    e.preventDefault();
    if (!targetUsername.trim() || busy) return;
    setBusy(true);
    setFeedback(null);
    try {
      await onSendRequest(targetUsername.trim());
      setFeedback({ type: 'ok', text: `@${targetUsername.trim()} kullanıcısına istek gönderildi.` });
      setTargetUsername('');
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'İstek gönderilemedi.',
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex-1 flex flex-col min-w-0 bg-white dark:bg-[#11141C]">
      <header className="h-14 shrink-0 px-3 sm:px-5 border-b border-slate-200 dark:border-slate-800/80 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onToggleMobileNav}
            aria-label="Menüyü Aç"
            className="lg:hidden p-2 -ml-1 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <Menu className="w-5 h-5" />
          </button>
          <Users className="w-4 h-4 text-slate-400 shrink-0 hidden sm:block" />
          <h1 className="font-display font-semibold text-sm sm:text-base text-slate-900 dark:text-white whitespace-nowrap">
            Arkadaşlar
          </h1>

          <div className="hidden md:flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-[#0B0D12] ml-2">
            <button
              type="button"
              onClick={() => setTab('online')}
              className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                tab === 'online'
                  ? 'bg-white dark:bg-[#1B202C] text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Çevrimiçi ({onlineFriends.length})
            </button>
            <button
              type="button"
              onClick={() => setTab('all')}
              className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                tab === 'all'
                  ? 'bg-white dark:bg-[#1B202C] text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Tümü ({friends.length})
            </button>
            <button
              type="button"
              onClick={() => setTab('pending')}
              className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                tab === 'pending'
                  ? 'bg-white dark:bg-[#1B202C] text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Bekleyen ({pendingCount})
            </button>
            <button
              type="button"
              onClick={() => setTab('add')}
              className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                tab === 'add'
                  ? 'bg-indigo-600 text-white'
                  : 'text-indigo-600 dark:text-indigo-400 hover:bg-indigo-50 dark:hover:bg-indigo-950/30'
              }`}
            >
              Arkadaş Ekle
            </button>
          </div>
        </div>

        <button
          type="button"
          onClick={onToggleNotifications}
          title="Bildirim Merkezi"
          className="relative p-2 rounded-lg text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
        >
          <Bell className="w-4 h-4" />
          {unreadNotifications > 0 && (
            <span className="absolute top-1 right-1 min-w-[14px] h-[14px] px-1 rounded-full bg-rose-600 text-[9px] font-bold text-white flex items-center justify-center tabular-nums">
              {unreadNotifications > 9 ? '9+' : unreadNotifications}
            </span>
          )}
        </button>
      </header>

      {/* Mobile Tab Bar */}
      <div className="md:hidden flex items-center gap-1 p-2 border-b border-slate-200 dark:border-slate-800 overflow-x-auto">
        {(['online', 'all', 'pending', 'add'] as const).map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => setTab(t)}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap ${
              tab === t
                ? 'bg-indigo-600 text-white'
                : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
            }`}
          >
            {t === 'online'
              ? `Çevrimiçi (${onlineFriends.length})`
              : t === 'all'
                ? `Tümü (${friends.length})`
                : t === 'pending'
                  ? `Bekleyen (${pendingCount})`
                  : 'Arkadaş Ekle'}
          </button>
        ))}
      </div>

      <div className="flex-1 overflow-y-auto p-4 sm:p-6 max-w-4xl w-full mx-auto space-y-6">
        {tab === 'add' && (
          <div className="space-y-6">
            <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0D12]">
              <h2 className="font-display font-semibold text-base text-slate-900 dark:text-white">
                Kullanıcı Adı ile Arkadaş Ekle
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                Arkadaşınızın kullanıcı adını girerek gerçek zamanlı arkadaşlık isteği gönderebilirsiniz.
              </p>

              <form onSubmit={handleAddSubmit} className="mt-4 flex flex-col sm:flex-row gap-2.5">
                <input
                  type="text"
                  value={targetUsername}
                  onChange={(e) => setTargetUsername(e.target.value)}
                  placeholder="Örn: arda_dev veya defne_ui"
                  className="flex-1 px-3.5 py-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#11141C] text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
                <button
                  type="submit"
                  disabled={busy || !targetUsername.trim()}
                  className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-semibold transition-colors whitespace-nowrap"
                >
                  <UserPlus className="w-4 h-4" />
                  <span>İstek Gönder</span>
                </button>
              </form>

              {feedback && (
                <p
                  className={`mt-3 text-xs font-medium ${
                    feedback.type === 'ok' ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-500'
                  }`}
                >
                  {feedback.text}
                </p>
              )}
            </div>

            {suggestions.length > 0 && (
              <div>
                <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400 mb-3">
                  Topluluk Üyeleri
                </h3>
                <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                  {suggestions.map((u) => (
                    <div
                      key={u.id}
                      className="flex items-center justify-between gap-3 px-4 py-3 bg-white dark:bg-[#11141C]"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <Avatar src={u.avatarUrl} name={u.displayName} size="md" />
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                            {u.displayName}
                          </p>
                          <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                            @{u.username} {u.customStatus ? `· ${u.customStatus}` : ''}
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => onSendRequest(u.username)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
                      >
                        <UserPlus className="w-3.5 h-3.5" />
                        <span>Ekle</span>
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {tab === 'pending' && (
          <div className="space-y-6">
            <div>
              <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400 mb-3">
                Gelen İstekler ({incoming.length})
              </h3>
              {incoming.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-slate-500 py-6 border border-slate-200 dark:border-slate-800 rounded-xl text-center">
                  Bekleyen gelen arkadaşlık isteği yok.
                </p>
              ) : (
                <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                  {incoming.map((item) => (
                    <div
                      key={item.friendshipId}
                      className="flex items-center justify-between gap-3 px-4 py-3"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <Avatar src={item.peer.avatarUrl} name={item.peer.displayName} size="md" />
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                            {item.peer.displayName}
                          </p>
                          <p className="text-xs text-slate-500 truncate">@{item.peer.username}</p>
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => onRespondRequest(item.friendshipId, 'accept')}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold"
                        >
                          <Check className="w-3.5 h-3.5" />
                          <span>Kabul Et</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => onRespondRequest(item.friendshipId, 'reject')}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:text-rose-500"
                        >
                          <X className="w-3.5 h-3.5" />
                          <span>Reddet</span>
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div>
              <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400 mb-3">
                Gönderilen İstekler ({outgoing.length})
              </h3>
              {outgoing.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-slate-500 py-6 border border-slate-200 dark:border-slate-800 rounded-xl text-center">
                  Gönderilmiş bekleyen istek bulunmuyor.
                </p>
              ) : (
                <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                  {outgoing.map((item) => (
                    <div
                      key={item.friendshipId}
                      className="flex items-center justify-between gap-3 px-4 py-3"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <Avatar src={item.peer.avatarUrl} name={item.peer.displayName} size="md" />
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                            {item.peer.displayName}
                          </p>
                          <p className="text-xs text-slate-500 truncate">
                            @{item.peer.username} · Yanıt bekleniyor
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => onRemoveFriend(item.friendshipId)}
                        className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-rose-500"
                      >
                        İptal Et
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {(tab === 'all' || tab === 'online') && (
          <div>
            {(() => {
              const list = tab === 'online' ? onlineFriends : friends;
              if (list.length === 0) {
                return (
                  <div className="py-12 px-6 text-center border border-slate-200 dark:border-slate-800 rounded-xl">
                    <UserCheck className="w-8 h-8 text-slate-300 dark:text-slate-700 mx-auto mb-3" />
                    <p className="text-sm font-semibold text-slate-800 dark:text-slate-200">
                      {tab === 'online' ? 'Şu anda çevrimiçi arkadaşınız yok' : 'Henüz arkadaş listeniz boş'}
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 mb-4">
                      Topluluk üyelerini ekleyerek şifreli direkt mesajlaşma ve sesli aramaya başlayın.
                    </p>
                    <button
                      type="button"
                      onClick={() => setTab('add')}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold"
                    >
                      <UserPlus className="w-4 h-4" />
                      <span>Arkadaş Ekle</span>
                    </button>
                  </div>
                );
              }
              return (
                <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                  {list.map((item) => (
                    <div
                      key={item.friendshipId}
                      className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-slate-50 dark:hover:bg-[#161A24]/60 transition-colors"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <Avatar
                          src={item.peer.avatarUrl}
                          name={item.peer.displayName}
                          size="md"
                          status={item.peer.isOnline ? (item.peer.statusMode as 'online' | 'idle' | 'dnd') : 'offline'}
                        />
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                            {item.peer.displayName}
                          </p>
                          <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                            @{item.peer.username} ·{' '}
                            {item.peer.isOnline
                              ? item.peer.customStatus || 'Çevrimiçi'
                              : 'Çevrimdışı'}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => onOpenDm(item.peer.id)}
                          title="Mesaj Gönder"
                          className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:text-indigo-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                        >
                          <MessageSquare className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            onStartCall(item.peer.id, item.peer.displayName, item.peer.avatarUrl)
                          }
                          title="Sesli Arama Başlat"
                          className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:text-emerald-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                        >
                          <PhoneCall className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onRemoveFriend(item.friendshipId)}
                          title="Arkadaşlıktan Çıkar"
                          className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-rose-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                        >
                          <UserMinus className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              );
            })()}
          </div>
        )}
      </div>
    </div>
  );
}
