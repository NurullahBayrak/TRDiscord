import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BarChart3,
  ChevronDown,
  Hash,
  Headphones,
  HeadphoneOff,
  Home,
  Mic,
  MicOff,
  Moon,
  PhoneOff,
  Plus,
  Settings,
  Shield,
  Sun,
  UserPlus,
  Users,
  Volume2,
  X,
} from 'lucide-react';
import { AnalyticsDashboard } from './components/AnalyticsDashboard';
import { AuthScreen } from './components/AuthScreen';
import { Avatar } from './components/Avatar';
import { CallOverlay } from './components/CallOverlay';
import { ChatArea } from './components/ChatArea';
import { FriendsView } from './components/FriendsView';
import {
  ChannelCreateModal,
  ProfileSettingsModal,
  ServerAdminModal,
  ServerCreateJoinModal,
} from './components/Modals';
import { NotificationPanel } from './components/NotificationPanel';
import { useWebRtcVoice } from './hooks/useWebRtcVoice';
import { apiFetch, getAuthToken, setAuthToken } from './lib/api';
import {
  type AppCryptoKey,
  decryptText,
  deriveDmAesKey,
  encryptText,
  getKeyFingerprint,
  importChannelAesKey,
} from './lib/crypto';
import { handleStaticWsSend, subscribeStaticRealtime } from './lib/localBackend';
import { getInitials } from './lib/format';
import type {
  DmThread,
  EncryptedMessage,
  FileAttachment,
  FriendshipItem,
  NotificationItem,
  ServerItem,
  ServerMember,
  UserProfile,
  VoiceParticipant,
} from './types';

type ActiveView = 'server' | 'friends' | 'dm' | 'analytics';

export default function App() {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [privateKey, setPrivateKey] = useState<AppCryptoKey | null>(null);
  const [theme, setTheme] = useState<'dark' | 'light'>('dark');

  const [view, setView] = useState<ActiveView>('server');
  const [servers, setServers] = useState<ServerItem[]>([]);
  const [activeServerId, setActiveServerId] = useState<string | null>(null);
  const [activeChannelId, setActiveChannelId] = useState<string | null>(null);
  const [members, setMembers] = useState<ServerMember[]>([]);

  const [dmThreads, setDmThreads] = useState<DmThread[]>([]);
  const [activeDmPeerId, setActiveDmPeerId] = useState<string | null>(null);

  const [messages, setMessages] = useState<EncryptedMessage[]>([]);
  const [e2eeFingerprint, setE2eeFingerprint] = useState('AES-256-GCM');
  const [typingMap, setTypingMap] = useState<Record<string, number>>({});

  const [friends, setFriends] = useState<FriendshipItem[]>([]);
  const [incomingFriends, setIncomingFriends] = useState<FriendshipItem[]>([]);
  const [outgoingFriends, setOutgoingFriends] = useState<FriendshipItem[]>([]);
  const [friendSuggestions, setFriendSuggestions] = useState<
    { id: string; username: string; displayName: string; avatarUrl: string | null; customStatus: string }[]
  >([]);

  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [voiceParticipants, setVoiceParticipants] = useState<Record<string, VoiceParticipant[]>>({});
  const [onlineUserIds, setOnlineUserIds] = useState<string[]>([]);

  // Voice & Audio Bar controls
  const [micMuted, setMicMuted] = useState(false);
  const [deafened, setDeafened] = useState(false);

  // Panels & Modals
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [showMembersDrawer, setShowMembersDrawer] = useState(true);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [profileModalOpen, setProfileModalOpen] = useState(false);
  const [serverModalOpen, setServerModalOpen] = useState(false);
  const [channelModalState, setChannelModalState] = useState<{ open: boolean; type: 'text' | 'voice' }>({
    open: false,
    type: 'text',
  });
  const [adminModalOpen, setAdminModalOpen] = useState(false);

  const channelKeysCacheRef = useRef<Map<string, AppCryptoKey>>(new Map());
  const dmKeysCacheRef = useRef<Map<string, AppCryptoKey>>(new Map());
  const typingLastSentRef = useRef<number>(0);

  // Sync theme class on <html>
  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
  }, [theme]);

  const toggleTheme = useCallback(() => {
    setTheme((prev) => {
      const next = prev === 'dark' ? 'light' : 'dark';
      if (user && getAuthToken()) {
        apiFetch('/api/profile', {
          method: 'PATCH',
          body: JSON.stringify({ theme: next }),
        }).catch(() => {});
      }
      return next;
    });
  }, [user]);

  const wsSend = useCallback(
    (payload: Record<string, unknown>) => {
      if (user) {
        handleStaticWsSend(user, payload);
      }
    },
    [user]
  );

  const voice = useWebRtcVoice({
    wsSend,
    currentUserId: user?.id ?? null,
    micMuted,
    deafened,
  });

  const activeServer = useMemo(
    () => servers.find((s) => s.id === activeServerId) ?? null,
    [servers, activeServerId]
  );

  const activeChannel = useMemo(
    () => activeServer?.channels.find((c) => c.id === activeChannelId) ?? null,
    [activeServer, activeChannelId]
  );

  const activeDmPeer = useMemo(
    () => dmThreads.find((t) => t.peerId === activeDmPeerId) ?? null,
    [dmThreads, activeDmPeerId]
  );

  // Key resolvers
  const getChannelKey = useCallback(
    async (channelId: string): Promise<AppCryptoKey | null> => {
      const cached = channelKeysCacheRef.current.get(channelId);
      if (cached) return cached;
      for (const s of servers) {
        const ch = s.channels.find((c) => c.id === channelId);
        if (ch?.e2eeKeyB64) {
          const imported = await importChannelAesKey(ch.e2eeKeyB64);
          channelKeysCacheRef.current.set(channelId, imported);
          return imported;
        }
      }
      return null;
    },
    [servers]
  );

  const getDmKey = useCallback(
    async (peerId: string, peerPublicKeyJwk?: string): Promise<AppCryptoKey | null> => {
      if (!privateKey) return null;
      const cached = dmKeysCacheRef.current.get(peerId);
      if (cached) return cached;
      const jwk = peerPublicKeyJwk || dmThreads.find((t) => t.peerId === peerId)?.publicKeyJwk;
      if (!jwk) return null;
      const derived = await deriveDmAesKey(privateKey, jwk);
      dmKeysCacheRef.current.set(peerId, derived);
      return derived;
    },
    [privateKey, dmThreads]
  );

  // Data loaders
  const loadServers = useCallback(async () => {
    const res = await apiFetch<{ servers: ServerItem[] }>('/api/servers');
    setServers(res.servers);
    if (res.servers.length > 0) {
      setActiveServerId((prev) => {
        if (prev && res.servers.some((s) => s.id === prev)) return prev;
        return res.servers[0].id;
      });
    }
    return res.servers;
  }, []);

  const loadFriends = useCallback(async () => {
    const res = await apiFetch<{
      friends: FriendshipItem[];
      incoming: FriendshipItem[];
      outgoing: FriendshipItem[];
      suggestions: {
        id: string;
        username: string;
        displayName: string;
        avatarUrl: string | null;
        customStatus: string;
      }[];
    }>('/api/friends');
    setFriends(res.friends);
    setIncomingFriends(res.incoming);
    setOutgoingFriends(res.outgoing);
    setFriendSuggestions(res.suggestions);
  }, []);

  const loadDmThreads = useCallback(async () => {
    const res = await apiFetch<{ threads: DmThread[] }>('/api/dm/threads');
    setDmThreads(res.threads);
  }, []);

  const loadNotifications = useCallback(async () => {
    const res = await apiFetch<{ notifications: NotificationItem[] }>('/api/notifications');
    setNotifications(res.notifications);
  }, []);

  const loadServerMembers = useCallback(async (serverId: string) => {
    const res = await apiFetch<{ members: ServerMember[] }>(`/api/servers/${serverId}/members`);
    setMembers(res.members);
  }, []);

  // Ensure a text channel is selected when active server changes
  useEffect(() => {
    if (!activeServer) return;
    if (!activeChannelId || !activeServer.channels.some((c) => c.id === activeChannelId)) {
      const firstText = activeServer.channels.find((c) => c.type === 'text');
      if (firstText) setActiveChannelId(firstText.id);
    }
    loadServerMembers(activeServer.id).catch(() => {});
  }, [activeServer, activeChannelId, loadServerMembers]);

  // Load & decrypt messages when switching channel or DM
  useEffect(() => {
    if (!user) return;
    let cancelled = false;

    async function loadActiveMessages() {
      if (view === 'server' && activeChannelId && activeChannel?.type === 'text') {
        const key = await getChannelKey(activeChannelId);
        if (key) {
          getKeyFingerprint(key).then((fp) => {
            if (!cancelled) setE2eeFingerprint(fp);
          });
        }
        const res = await apiFetch<{ messages: EncryptedMessage[] }>(
          `/api/channels/${activeChannelId}/messages`
        );
        const decrypted = await Promise.all(
          res.messages.map(async (m) => ({
            ...m,
            decryptedText: key ? await decryptText(m.ciphertext, m.iv, key) : m.ciphertext,
          }))
        );
        if (!cancelled) setMessages(decrypted);
      } else if (view === 'dm' && activeDmPeerId) {
        const res = await apiFetch<{
          peer: { publicKeyJwk: string };
          messages: EncryptedMessage[];
        }>(`/api/dm/${activeDmPeerId}/messages`);
        const key = await getDmKey(activeDmPeerId, res.peer.publicKeyJwk);
        if (key) {
          getKeyFingerprint(key).then((fp) => {
            if (!cancelled) setE2eeFingerprint(fp);
          });
        }
        const decrypted = await Promise.all(
          res.messages.map(async (m) => ({
            ...m,
            decryptedText: key ? await decryptText(m.ciphertext, m.iv, key) : m.ciphertext,
          }))
        );
        if (!cancelled) setMessages(decrypted);
      }
    }

    loadActiveMessages().catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [user, view, activeChannelId, activeChannel, activeDmPeerId, getChannelKey, getDmKey]);

  // Subscribe to cross-tab static real-time events (BroadcastChannel + local sync)
  useEffect(() => {
    const token = getAuthToken();
    if (!user || !token) return;

    const unsubscribe = subscribeStaticRealtime(async (msg) => {
      const type = String(msg.type);

      if (type === 'auth:ok') {
        if (Array.isArray(msg.onlineUserIds)) {
          setOnlineUserIds(msg.onlineUserIds as string[]);
        }
        if (msg.voiceState && typeof msg.voiceState === 'object') {
          setVoiceParticipants(msg.voiceState as Record<string, VoiceParticipant[]>);
        }
        return;
      }

      if (type === 'presence:update' && Array.isArray(msg.onlineUserIds)) {
        const onlineSet = new Set(msg.onlineUserIds as string[]);
        setOnlineUserIds(msg.onlineUserIds as string[]);
        setMembers((prev) =>
          prev.map((m) => ({
            ...m,
            isOnline: onlineSet.has(m.id) ? m.statusMode !== 'offline' : m.isOnline && m.id.startsWith('usr_'),
          }))
        );
        loadFriends().catch(() => {});
        loadDmThreads().catch(() => {});
        return;
      }

      if (type === 'voice:participants' && typeof msg.channelId === 'string') {
        setVoiceParticipants((prev) => ({
          ...prev,
          [String(msg.channelId)]: (msg.participants as VoiceParticipant[]) || [],
        }));
        return;
      }

      if (
        type === 'notification:new' &&
        msg.notification &&
        (!msg.targetUserId || msg.targetUserId === user.id)
      ) {
        const notif = msg.notification as NotificationItem;
        setNotifications((prev) =>
          prev.some((x) => x.id === notif.id) ? prev : [notif, ...prev]
        );
        return;
      }

      if (type === 'friends:updated') {
        loadFriends().catch(() => {});
        loadDmThreads().catch(() => {});
        return;
      }

      if (type === 'server:updated') {
        const updatedSrvId = typeof msg.serverId === 'string' ? msg.serverId : null;
        loadServers().catch(() => {});
        if (updatedSrvId && updatedSrvId === activeServerId) {
          loadServerMembers(updatedSrvId).catch(() => {});
        }
        return;
      }

      if (type === 'server:removed') {
        if (!msg.targetUserId || msg.targetUserId === user.id) {
          loadServers().catch(() => {});
        }
        return;
      }

      if (type === 'user:updated' || type === 'directory:updated') {
        if (activeServerId) loadServerMembers(activeServerId).catch(() => {});
        loadFriends().catch(() => {});
        loadDmThreads().catch(() => {});
        return;
      }

      if (type === 'typing:indicator') {
        const senderId = String(msg.userId);
        if (senderId === user.id) return;
        const matchesChannel = view === 'server' && msg.channelId === activeChannelId;
        const matchesDm = view === 'dm' && msg.dmPeerId === user.id && senderId === activeDmPeerId;
        if (matchesChannel || matchesDm) {
          const name = String(msg.displayName || 'Bir üye');
          setTypingMap((prev) => ({ ...prev, [name]: Date.now() + 3000 }));
        }
        return;
      }

      if (type === 'message:created' && msg.message) {
        const incoming = msg.message as EncryptedMessage;
        const expectedDmId = activeDmPeerId ? [user.id, activeDmPeerId].sort().join('__') : null;
        const belongsHere =
          (view === 'server' && incoming.channelId === activeChannelId) ||
          (view === 'dm' && incoming.dmThreadId === expectedDmId);

        if (!belongsHere) return;

        let aesKey: AppCryptoKey | null = null;
        if (incoming.channelId) {
          aesKey = await getChannelKey(incoming.channelId);
        } else if (activeDmPeerId) {
          aesKey = await getDmKey(activeDmPeerId);
        }

        const decryptedText = aesKey
          ? await decryptText(incoming.ciphertext, incoming.iv, aesKey)
          : incoming.ciphertext;

        setMessages((prev) => {
          if (prev.some((m) => m.id === incoming.id)) return prev;
          return [...prev, { ...incoming, decryptedText }];
        });
        return;
      }

      if (type === 'message:updated') {
        const messageId = String(msg.messageId);
        const ciphertext = String(msg.ciphertext);
        const iv = String(msg.iv);
        const editedAt = Number(msg.editedAt);

        let aesKey: AppCryptoKey | null = null;
        if (typeof msg.channelId === 'string') {
          aesKey = await getChannelKey(msg.channelId);
        } else if (activeDmPeerId) {
          aesKey = await getDmKey(activeDmPeerId);
        }
        const decryptedText = aesKey ? await decryptText(ciphertext, iv, aesKey) : ciphertext;
        setMessages((prev) =>
          prev.map((m) =>
            m.id === messageId ? { ...m, ciphertext, iv, editedAt, decryptedText } : m
          )
        );
        return;
      }

      if (type === 'message:deleted') {
        const messageId = String(msg.messageId);
        setMessages((prev) => prev.filter((m) => m.id !== messageId));
        return;
      }

      if (
        (type.startsWith('call:') || type.startsWith('rtc:')) &&
        (!msg.targetUserId || msg.targetUserId === user.id) &&
        msg.fromUserId !== user.id
      ) {
        voice.handleSignalingMessage(msg);
      }
    });

    handleStaticWsSend(user, { type: 'auth' });
    return unsubscribe;
  }, [
    user,
    view,
    activeServerId,
    activeChannelId,
    activeDmPeerId,
    getChannelKey,
    getDmKey,
    loadServers,
    loadServerMembers,
    loadFriends,
    loadDmThreads,
    voice.handleSignalingMessage,
  ]);

  // Clean expired typing indicators
  useEffect(() => {
    const id = window.setInterval(() => {
      const now = Date.now();
      setTypingMap((prev) => {
        const next: Record<string, number> = {};
        let changed = false;
        for (const [k, exp] of Object.entries(prev)) {
          if (exp > now) next[k] = exp;
          else changed = true;
        }
        return changed ? next : prev;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, []);

  async function handleAuthenticated(authedUser: UserProfile, privKey: AppCryptoKey | null) {
    setUser(authedUser);
    setPrivateKey(privKey);
    if (authedUser.theme === 'light' || authedUser.theme === 'dark') {
      setTheme(authedUser.theme);
    }
    const srvList = await loadServers();
    if (srvList.length > 0) {
      setActiveServerId(srvList[0].id);
      const firstText = srvList[0].channels.find((c) => c.type === 'text');
      if (firstText) setActiveChannelId(firstText.id);
    }
    await Promise.all([loadFriends(), loadDmThreads(), loadNotifications()]);
  }

  async function handleLogout() {
    await apiFetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
    setAuthToken(null);
    setUser(null);
    setPrivateKey(null);
    setServers([]);
    setMessages([]);
    setProfileModalOpen(false);
  }

  async function handleSendMessage(text: string, attachment: FileAttachment | null) {
    if (view === 'server' && activeChannelId) {
      const key = await getChannelKey(activeChannelId);
      if (!key) return;
      const enc = await encryptText(text, key);
      await apiFetch('/api/messages', {
        method: 'POST',
        body: JSON.stringify({
          channelId: activeChannelId,
          ciphertext: enc.ciphertext,
          iv: enc.iv,
          attachmentId: attachment?.id ?? null,
        }),
      });
    } else if (view === 'dm' && activeDmPeerId) {
      const key = await getDmKey(activeDmPeerId);
      if (!key) return;
      const enc = await encryptText(text, key);
      await apiFetch('/api/messages', {
        method: 'POST',
        body: JSON.stringify({
          dmPeerId: activeDmPeerId,
          ciphertext: enc.ciphertext,
          iv: enc.iv,
          attachmentId: attachment?.id ?? null,
        }),
      });
    }
  }

  async function handleEditMessage(messageId: string, newText: string) {
    let key: AppCryptoKey | null = null;
    if (view === 'server' && activeChannelId) {
      key = await getChannelKey(activeChannelId);
    } else if (view === 'dm' && activeDmPeerId) {
      key = await getDmKey(activeDmPeerId);
    }
    if (!key) return;
    const enc = await encryptText(newText, key);
    await apiFetch(`/api/messages/${messageId}`, {
      method: 'PATCH',
      body: JSON.stringify({ ciphertext: enc.ciphertext, iv: enc.iv }),
    });
  }

  async function handleDeleteMessage(messageId: string) {
    await apiFetch(`/api/messages/${messageId}`, { method: 'DELETE' });
  }

  function handleTyping() {
    const now = Date.now();
    if (now - typingLastSentRef.current < 1500) return;
    typingLastSentRef.current = now;
    if (view === 'server' && activeChannelId) {
      wsSend({ type: 'typing:start', channelId: activeChannelId });
    } else if (view === 'dm' && activeDmPeerId) {
      wsSend({ type: 'typing:start', dmPeerId: activeDmPeerId });
    }
  }

  if (!user) {
    return (
      <AuthScreen
        theme={theme}
        onToggleTheme={toggleTheme}
        onAuthenticated={handleAuthenticated}
      />
    );
  }

  const unreadNotifications = notifications.filter((n) => !n.isRead).length;
  const textChannels = activeServer?.channels.filter((c) => c.type === 'text') ?? [];
  const voiceChannelsList = activeServer?.channels.filter((c) => c.type === 'voice') ?? [];
  const canManageChannels =
    activeServer?.myRole.permissions.includes('ADMINISTRATOR') ||
    activeServer?.myRole.permissions.includes('MANAGE_CHANNELS') ||
    false;
  const canManageMessages =
    activeServer?.myRole.permissions.includes('ADMINISTRATOR') ||
    activeServer?.myRole.permissions.includes('MANAGE_MESSAGES') ||
    false;

  const isHomeMode = view === 'friends' || view === 'dm';

  const sidebarContent = (
    <div className="flex h-full">
      {/* 1. Far-left Server Rail */}
      <nav
        aria-label="Sunucular"
        className="w-[72px] shrink-0 bg-slate-100 dark:bg-[#0B0D12] border-r border-slate-200 dark:border-slate-800/80 flex flex-col items-center py-3 gap-2.5 overflow-y-auto"
      >
        <button
          type="button"
          onClick={() => {
            setView('friends');
            setMobileNavOpen(false);
          }}
          title="Arkadaşlar ve Direkt Mesajlar"
          className={`w-12 h-12 rounded-2xl flex items-center justify-center transition-all ${
            isHomeMode
              ? 'bg-indigo-600 text-white rounded-xl'
              : 'bg-white dark:bg-[#161A24] text-slate-700 dark:text-slate-300 hover:bg-indigo-600 hover:text-white border border-slate-200 dark:border-slate-800'
          }`}
        >
          <Home className="w-5 h-5" />
        </button>

        <div className="w-8 h-px bg-slate-200 dark:bg-slate-800 my-0.5" />

        {servers.map((srv) => {
          const selected = view === 'server' && activeServerId === srv.id;
          return (
            <button
              key={srv.id}
              type="button"
              onClick={() => {
                setView('server');
                setActiveServerId(srv.id);
                const firstText = srv.channels.find((c) => c.type === 'text');
                if (firstText) setActiveChannelId(firstText.id);
                setMobileNavOpen(false);
              }}
              title={srv.name}
              className={`relative w-12 h-12 rounded-2xl overflow-hidden flex items-center justify-center font-display font-bold text-sm transition-all ${
                selected
                  ? 'ring-2 ring-indigo-500 ring-offset-2 ring-offset-slate-100 dark:ring-offset-[#0B0D12] rounded-xl'
                  : 'hover:rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#161A24] text-slate-800 dark:text-slate-200'
              }`}
            >
              {srv.iconUrl ? (
                <img
                  src={srv.iconUrl}
                  alt={srv.name}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
              ) : (
                <span>{getInitials(srv.name)}</span>
              )}
            </button>
          );
        })}

        <button
          type="button"
          onClick={() => setServerModalOpen(true)}
          title="Sunucu Oluştur veya Katıl"
          className="w-12 h-12 rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/10 flex items-center justify-center transition-colors"
        >
          <Plus className="w-5 h-5" />
        </button>

        <div className="mt-auto pt-2 flex flex-col items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setView('analytics');
              setMobileNavOpen(false);
            }}
            title="Etkileşim Analiz Paneli"
            className={`w-12 h-12 rounded-2xl flex items-center justify-center transition-all ${
              view === 'analytics'
                ? 'bg-indigo-600 text-white rounded-xl'
                : 'bg-white dark:bg-[#161A24] text-slate-600 dark:text-slate-300 hover:text-indigo-500 border border-slate-200 dark:border-slate-800'
            }`}
          >
            <BarChart3 className="w-5 h-5" />
          </button>

          <button
            type="button"
            onClick={toggleTheme}
            title={theme === 'dark' ? 'Aydınlık Mod' : 'Karanlık Mod'}
            className="w-10 h-10 rounded-xl text-slate-500 dark:text-slate-400 hover:bg-slate-200 dark:hover:bg-slate-800 flex items-center justify-center transition-colors"
          >
            {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
        </div>
      </nav>

      {/* 2. Channel / DM Sidebar + Bottom Profile Controls */}
      <aside className="w-[248px] shrink-0 bg-slate-50 dark:bg-[#0E1118] border-r border-slate-200 dark:border-slate-800/80 flex flex-col">
        {isHomeMode || view === 'analytics' ? (
          <>
            <div className="h-14 px-4 border-b border-slate-200 dark:border-slate-800/80 flex items-center justify-between">
              <span className="font-display font-bold text-sm text-slate-900 dark:text-white">
                TRDiscord
              </span>
              <button
                type="button"
                onClick={() => setMobileNavOpen(false)}
                className="lg:hidden p-1 text-slate-500"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-2.5 space-y-1 flex-1 overflow-y-auto">
              <button
                type="button"
                onClick={() => {
                  setView('friends');
                  setMobileNavOpen(false);
                }}
                className={`w-full flex items-center justify-between px-3 py-2 rounded-lg text-xs font-semibold transition-colors ${
                  view === 'friends'
                    ? 'bg-indigo-600 text-white'
                    : 'text-slate-700 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800/60'
                }`}
              >
                <span className="flex items-center gap-2.5">
                  <Users className="w-4 h-4" />
                  <span>Arkadaşlar</span>
                </span>
                {incomingFriends.length > 0 && (
                  <span className="px-1.5 py-0.5 rounded-full bg-rose-600 text-white text-[10px] tabular-nums">
                    {incomingFriends.length}
                  </span>
                )}
              </button>

              <button
                type="button"
                onClick={() => {
                  setView('analytics');
                  setMobileNavOpen(false);
                }}
                className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-semibold transition-colors ${
                  view === 'analytics'
                    ? 'bg-indigo-600 text-white'
                    : 'text-slate-700 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800/60'
                }`}
              >
                <BarChart3 className="w-4 h-4" />
                <span>Analiz Paneli</span>
              </button>

              <div className="pt-4 px-2 pb-1">
                <span className="text-[11px] font-semibold text-slate-400">
                  Direkt Mesajlar (Şifreli)
                </span>
              </div>

              {dmThreads.map((t) => (
                <button
                  key={t.peerId}
                  type="button"
                  onClick={() => {
                    setActiveDmPeerId(t.peerId);
                    setView('dm');
                    setMobileNavOpen(false);
                  }}
                  className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-left transition-colors ${
                    view === 'dm' && activeDmPeerId === t.peerId
                      ? 'bg-slate-200 dark:bg-[#1B202C] text-slate-900 dark:text-white'
                      : 'text-slate-700 dark:text-slate-300 hover:bg-slate-200/50 dark:hover:bg-slate-800/40'
                  }`}
                >
                  <Avatar
                    src={t.avatarUrl}
                    name={t.displayName}
                    size="sm"
                    status={t.isOnline ? (t.statusMode as 'online' | 'idle' | 'dnd') : 'offline'}
                  />
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-semibold truncate">{t.displayName}</p>
                    <p className="text-[11px] text-slate-500 truncate">
                      {t.customStatus || `@${t.username}`}
                    </p>
                  </div>
                </button>
              ))}
            </div>
          </>
        ) : activeServer ? (
          <>
            <div className="h-14 px-4 border-b border-slate-200 dark:border-slate-800/80 flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setAdminModalOpen(true)}
                className="flex items-center justify-between gap-2 min-w-0 flex-1 text-left hover:opacity-80"
              >
                <span className="font-display font-bold text-sm text-slate-900 dark:text-white truncate">
                  {activeServer.name}
                </span>
                <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
              </button>
              <button
                type="button"
                onClick={() => setAdminModalOpen(true)}
                title="Rol Yönetimi ve Moderasyon"
                className="p-1.5 rounded-lg text-slate-500 hover:text-indigo-500 hover:bg-slate-200/60 dark:hover:bg-slate-800"
              >
                <Shield className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-2.5 space-y-5">
              {/* Text Channels */}
              <div>
                <div className="flex items-center justify-between px-2 mb-1.5">
                  <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                    Yazılı Kanallar
                  </span>
                  {canManageChannels && (
                    <button
                      type="button"
                      onClick={() => setChannelModalState({ open: true, type: 'text' })}
                      title="Yazılı Kanal Oluştur"
                      className="p-0.5 text-slate-400 hover:text-slate-900 dark:hover:text-white"
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                <div className="space-y-0.5">
                  {textChannels.map((ch) => {
                    const active = ch.id === activeChannelId;
                    return (
                      <button
                        key={ch.id}
                        type="button"
                        onClick={() => {
                          setActiveChannelId(ch.id);
                          setView('server');
                          setMobileNavOpen(false);
                        }}
                        className={`w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                          active
                            ? 'bg-slate-200 dark:bg-[#1B202C] text-slate-900 dark:text-white'
                            : 'text-slate-600 dark:text-slate-400 hover:bg-slate-200/50 dark:hover:bg-slate-800/40 hover:text-slate-900 dark:hover:text-slate-200'
                        }`}
                      >
                        <Hash className="w-3.5 h-3.5 shrink-0 opacity-70" />
                        <span className="truncate">{ch.name}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Voice Channels */}
              <div>
                <div className="flex items-center justify-between px-2 mb-1.5">
                  <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                    Sesli Kanallar
                  </span>
                  {canManageChannels && (
                    <button
                      type="button"
                      onClick={() => setChannelModalState({ open: true, type: 'voice' })}
                      title="Sesli Kanal Oluştur"
                      className="p-0.5 text-slate-400 hover:text-slate-900 dark:hover:text-white"
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                <div className="space-y-1">
                  {voiceChannelsList.map((ch) => {
                    const joined = voice.activeVoiceChannelId === ch.id;
                    const participants = voiceParticipants[ch.id] ?? [];
                    return (
                      <div key={ch.id} className="space-y-1">
                        <button
                          type="button"
                          onClick={() => {
                            if (joined) voice.leaveVoiceChannel();
                            else voice.joinVoiceChannel(ch.id);
                          }}
                          className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                            joined
                              ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                              : 'text-slate-600 dark:text-slate-400 hover:bg-slate-200/50 dark:hover:bg-slate-800/40 hover:text-slate-900 dark:hover:text-slate-200'
                          }`}
                        >
                          <span className="flex items-center gap-2 min-w-0">
                            <Volume2 className="w-3.5 h-3.5 shrink-0" />
                            <span className="truncate">{ch.name}</span>
                          </span>
                          {participants.length > 0 && (
                            <span className="text-[10px] font-mono tabular-nums opacity-75">
                              {participants.length}
                            </span>
                          )}
                        </button>

                        {participants.length > 0 && (
                          <div className="pl-5 space-y-1">
                            {participants.map((p) => (
                              <div
                                key={p.userId}
                                className="flex items-center justify-between gap-2 px-2 py-1 rounded-md text-xs text-slate-700 dark:text-slate-300"
                              >
                                <div className="flex items-center gap-2 min-w-0">
                                  <Avatar
                                    src={p.avatarUrl}
                                    name={p.displayName}
                                    size="xs"
                                    speaking={p.speaking}
                                  />
                                  <span className="truncate text-[11px]">{p.displayName}</span>
                                </div>
                                <div className="flex items-center gap-1 text-slate-400 shrink-0">
                                  {p.muted && <MicOff className="w-3 h-3 text-rose-500" />}
                                  {p.deafened && <HeadphoneOff className="w-3 h-3 text-rose-500" />}
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          </>
        ) : null}

        {/* Active Voice Connection Banner */}
        {voice.activeVoiceChannelId && (
          <div className="px-3 py-2 bg-emerald-500/10 border-t border-emerald-500/20 flex items-center justify-between gap-2 text-xs">
            <div className="min-w-0">
              <p className="font-semibold text-emerald-600 dark:text-emerald-400 truncate">
                Ses Bağlantısı Aktif
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                {voice.hasMic ? 'WebRTC Ses Akışı' : 'Yalnızca Dinleme'}
              </p>
            </div>
            <button
              type="button"
              onClick={voice.leaveVoiceChannel}
              title="Ses Kanalından Ayrıl"
              className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-500/10"
            >
              <PhoneOff className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Bottom User Profile Bar (Avatar + Mic Mute + Deafen + Settings) */}
        <div className="h-14 shrink-0 px-2.5 border-t border-slate-200 dark:border-slate-800/80 bg-slate-100/80 dark:bg-[#0B0D12] flex items-center justify-between gap-1.5">
          <button
            type="button"
            onClick={() => setProfileModalOpen(true)}
            className="flex items-center gap-2 min-w-0 flex-1 p-1 rounded-lg hover:bg-slate-200/70 dark:hover:bg-slate-800/60 text-left transition-colors"
          >
            <Avatar
              src={user.avatarUrl}
              name={user.displayName}
              size="sm"
              status={user.statusMode}
              speaking={voice.isSpeaking}
            />
            <div className="min-w-0">
              <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                {user.displayName}
              </p>
              <p className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                {user.customStatus || `@${user.username}`}
              </p>
            </div>
          </button>

          <div className="flex items-center gap-0.5 shrink-0">
            <button
              type="button"
              onClick={() => setMicMuted((m) => !m)}
              title={micMuted ? 'Mikrofonu Aç' : 'Mikrofonu Kapat'}
              className={`p-1.5 rounded-lg transition-colors ${
                micMuted || deafened
                  ? 'text-rose-500 bg-rose-500/10'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-800'
              }`}
            >
              {micMuted || deafened ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
            </button>

            <button
              type="button"
              onClick={() => setDeafened((d) => !d)}
              title={deafened ? 'Sağırlaştırmayı Kapat' : 'Sağırlaştır'}
              className={`p-1.5 rounded-lg transition-colors ${
                deafened
                  ? 'text-rose-500 bg-rose-500/10'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-800'
              }`}
            >
              {deafened ? <HeadphoneOff className="w-4 h-4" /> : <Headphones className="w-4 h-4" />}
            </button>

            <button
              type="button"
              onClick={() => setProfileModalOpen(true)}
              title="Profil ve Ayarlar"
              className="p-1.5 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-800 transition-colors"
            >
              <Settings className="w-4 h-4" />
            </button>
          </div>
        </div>
      </aside>
    </div>
  );

  return (
    <div className="h-screen w-screen overflow-hidden flex bg-white dark:bg-[#11141C] text-slate-900 dark:text-slate-100">
      {/* Desktop Sidebar */}
      <div className="hidden lg:flex h-full shrink-0">{sidebarContent}</div>

      {/* Mobile Slide-Over Navigation Drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-40 lg:hidden flex">
          <div className="relative z-10 flex h-full shadow-2xl">{sidebarContent}</div>
          <div
            onClick={() => setMobileNavOpen(false)}
            className="flex-1 bg-black/50 backdrop-blur-xs"
          />
        </div>
      )}

      {/* Main Content Area */}
      {view === 'analytics' ? (
        <AnalyticsDashboard
          unreadNotifications={unreadNotifications}
          onToggleMobileNav={() => setMobileNavOpen(true)}
          onToggleNotifications={() => setNotificationsOpen((v) => !v)}
        />
      ) : view === 'friends' ? (
        <FriendsView
          friends={friends}
          incoming={incomingFriends}
          outgoing={outgoingFriends}
          suggestions={friendSuggestions}
          unreadNotifications={unreadNotifications}
          onToggleMobileNav={() => setMobileNavOpen(true)}
          onToggleNotifications={() => setNotificationsOpen((v) => !v)}
          onSendRequest={async (uname) => {
            await apiFetch('/api/friends/request', {
              method: 'POST',
              body: JSON.stringify({ username: uname }),
            });
            await loadFriends();
          }}
          onRespondRequest={async (fid, action) => {
            await apiFetch(`/api/friends/${fid}/respond`, {
              method: 'POST',
              body: JSON.stringify({ action }),
            });
            await Promise.all([loadFriends(), loadDmThreads()]);
          }}
          onRemoveFriend={async (fid) => {
            await apiFetch(`/api/friends/${fid}`, { method: 'DELETE' });
            await loadFriends();
          }}
          onOpenDm={(peerId) => {
            setActiveDmPeerId(peerId);
            setView('dm');
          }}
          onStartCall={(peerId, name, avatar) => voice.startDirectCall(peerId, name, avatar)}
        />
      ) : view === 'dm' && activeDmPeer ? (
        <ChatArea
          title={activeDmPeer.displayName}
          subtitle={`@${activeDmPeer.username} · Doğrudan Şifreli Sohbet`}
          isDm={true}
          currentUserId={user.id}
          canManageMessages={false}
          isMutedInServer={false}
          e2eeFingerprint={e2eeFingerprint}
          messages={messages}
          typingUsers={Object.keys(typingMap)}
          unreadNotifications={unreadNotifications}
          showMembersDrawer={false}
          onToggleMobileNav={() => setMobileNavOpen(true)}
          onToggleNotifications={() => setNotificationsOpen((v) => !v)}
          onToggleMembersDrawer={() => {}}
          onStartDirectCall={() =>
            voice.startDirectCall(
              activeDmPeer.peerId,
              activeDmPeer.displayName,
              activeDmPeer.avatarUrl
            )
          }
          onSendMessage={handleSendMessage}
          onEditMessage={handleEditMessage}
          onDeleteMessage={handleDeleteMessage}
          onTyping={handleTyping}
        />
      ) : activeServer && activeChannel ? (
        <>
          <ChatArea
            title={activeChannel.name}
            subtitle={activeChannel.topic}
            isDm={false}
            serverId={activeServer.id}
            channelId={activeChannel.id}
            currentUserId={user.id}
            canManageMessages={canManageMessages}
            isMutedInServer={activeServer.myRole.isMuted}
            e2eeFingerprint={e2eeFingerprint}
            messages={messages}
            typingUsers={Object.keys(typingMap)}
            unreadNotifications={unreadNotifications}
            showMembersDrawer={showMembersDrawer}
            onToggleMobileNav={() => setMobileNavOpen(true)}
            onToggleNotifications={() => setNotificationsOpen((v) => !v)}
            onToggleMembersDrawer={() => setShowMembersDrawer((v) => !v)}
            onSendMessage={handleSendMessage}
            onEditMessage={handleEditMessage}
            onDeleteMessage={handleDeleteMessage}
            onTyping={handleTyping}
          />

          {/* Right Server Members Drawer */}
          {showMembersDrawer && (
            <aside className="hidden md:flex w-60 shrink-0 flex-col border-l border-slate-200 dark:border-slate-800/80 bg-slate-50 dark:bg-[#0E1118]">
              <div className="h-14 px-4 border-b border-slate-200 dark:border-slate-800/80 flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-700 dark:text-slate-300 tabular-nums">
                  Üyeler · {members.length}
                </span>
                <button
                  type="button"
                  onClick={() => setAdminModalOpen(true)}
                  className="text-[11px] font-medium text-indigo-600 dark:text-indigo-400 hover:underline"
                >
                  Yönet
                </button>
              </div>
              <div className="flex-1 overflow-y-auto p-3 space-y-2">
                {members.map((m) => (
                  <div
                    key={m.id}
                    className="group flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg hover:bg-slate-200/60 dark:hover:bg-slate-800/50 transition-colors"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <Avatar
                        src={m.avatarUrl}
                        name={m.displayName}
                        size="sm"
                        status={
                          m.isOnline || onlineUserIds.includes(m.id)
                            ? (m.statusMode as 'online' | 'idle' | 'dnd')
                            : 'offline'
                        }
                      />
                      <div className="min-w-0">
                        <p
                          className="text-xs font-semibold truncate"
                          style={{ color: m.roleColor }}
                        >
                          {m.displayName}
                        </p>
                        <p className="text-[10px] text-slate-500 truncate">
                          {m.roleName}
                          {m.isMuted ? ' · Susturuldu' : ''}
                        </p>
                      </div>
                    </div>

                    {m.id !== user.id && (
                      <button
                        type="button"
                        onClick={async () => {
                          await apiFetch('/api/friends/request', {
                            method: 'POST',
                            body: JSON.stringify({ username: m.username }),
                          }).catch(() => {});
                          await loadFriends();
                        }}
                        title="Arkadaş Ekle"
                        className="opacity-0 group-hover:opacity-100 p-1 rounded text-slate-400 hover:text-indigo-500"
                      >
                        <UserPlus className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </aside>
          )}
        </>
      ) : (
        <div className="flex-1 flex items-center justify-center p-6 text-center">
          <div>
            <p className="text-sm font-semibold text-slate-700 dark:text-slate-300">
              Başlamak için bir sunucu veya kanal seçin
            </p>
            <button
              type="button"
              onClick={() => setServerModalOpen(true)}
              className="mt-3 px-4 py-2 rounded-lg bg-indigo-600 text-white text-xs font-semibold"
            >
              Yeni Sunucu Oluştur
            </button>
          </div>
        </div>
      )}

      {/* Notification Center Panel */}
      <NotificationPanel
        open={notificationsOpen}
        notifications={notifications}
        onClose={() => setNotificationsOpen(false)}
        onMarkRead={async (id) => {
          await apiFetch(`/api/notifications/${id}/read`, { method: 'PATCH' });
          setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, isRead: true } : n)));
        }}
        onMarkAllRead={async () => {
          await apiFetch('/api/notifications/read-all', { method: 'POST' });
          setNotifications((prev) => prev.map((n) => ({ ...n, isRead: true })));
        }}
        onClearAll={async () => {
          await apiFetch('/api/notifications', { method: 'DELETE' });
          setNotifications([]);
        }}
        onNavigate={(target) => {
          if (target.view === 'friends') setView('friends');
          else if (target.view === 'dm' && target.dmUserId) {
            setActiveDmPeerId(target.dmUserId);
            setView('dm');
          } else if (target.view === 'server' && target.serverId) {
            setActiveServerId(target.serverId);
            if (target.channelId) setActiveChannelId(target.channelId);
            setView('server');
          }
        }}
      />

      {/* Active 1-on-1 WebRTC Call Overlay */}
      <CallOverlay
        activeCall={voice.activeCall}
        callSeconds={voice.callSeconds}
        micMuted={micMuted}
        deafened={deafened}
        hasMic={voice.hasMic}
        onToggleMic={() => setMicMuted((m) => !m)}
        onToggleDeafen={() => setDeafened((d) => !d)}
        onAccept={voice.acceptIncomingCall}
        onRejectOrEnd={voice.rejectOrEndCall}
      />

      {/* Modals */}
      <ProfileSettingsModal
        open={profileModalOpen}
        user={user}
        theme={theme}
        onToggleTheme={toggleTheme}
        onClose={() => setProfileModalOpen(false)}
        onUpdated={(u) => setUser(u)}
        onLogout={handleLogout}
      />

      <ServerCreateJoinModal
        open={serverModalOpen}
        onClose={() => setServerModalOpen(false)}
        onCreatedOrJoined={async (srvId, defChnId) => {
          const list = await loadServers();
          setActiveServerId(srvId);
          setView('server');
          if (defChnId) {
            setActiveChannelId(defChnId);
          } else {
            const target = list.find((s) => s.id === srvId);
            const firstText = target?.channels.find((c) => c.type === 'text');
            if (firstText) setActiveChannelId(firstText.id);
          }
        }}
      />

      {activeServer && (
        <>
          <ChannelCreateModal
            open={channelModalState.open}
            serverId={activeServer.id}
            initialType={channelModalState.type}
            onClose={() => setChannelModalState((s) => ({ ...s, open: false }))}
            onCreated={async (chnId) => {
              await loadServers();
              if (channelModalState.type === 'text') {
                setActiveChannelId(chnId);
              }
            }}
          />

          <ServerAdminModal
            open={adminModalOpen}
            server={activeServer}
            members={members}
            currentUserId={user.id}
            onClose={() => setAdminModalOpen(false)}
            onRefresh={async () => {
              await loadServers();
              await loadServerMembers(activeServer.id);
            }}
          />
        </>
      )}
    </div>
  );
}
