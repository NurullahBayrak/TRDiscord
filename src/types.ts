export interface UserProfile {
  id: string;
  username: string;
  displayName: string;
  email: string;
  avatarUrl: string | null;
  bio: string;
  customStatus: string;
  statusMode: 'online' | 'idle' | 'dnd' | 'offline';
  theme: 'dark' | 'light';
  publicKeyJwk: string;
  encryptedPrivateKey: string;
}

export interface Role {
  id: string;
  serverId: string;
  name: string;
  color: string;
  position: number;
  permissions: string[];
  isDefault: boolean;
}

export interface Channel {
  id: string;
  serverId: string;
  name: string;
  type: 'text' | 'voice';
  topic: string;
  position: number;
  e2eeKeyB64: string;
}

export interface ServerItem {
  id: string;
  name: string;
  description: string;
  iconUrl: string | null;
  ownerId: string;
  inviteCode: string;
  myRole: {
    id: string;
    name: string;
    color: string;
    permissions: string[];
    isMuted: boolean;
  };
  memberCount: number;
  channels: Channel[];
  roles: Role[];
}

export interface DiscoverServer {
  id: string;
  name: string;
  description: string;
  iconUrl: string | null;
  inviteCode: string;
  memberCount: number;
}

export interface ServerMember {
  id: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
  bio: string;
  customStatus: string;
  statusMode: string;
  isOnline: boolean;
  publicKeyJwk: string;
  roleId: string;
  roleName: string;
  roleColor: string;
  rolePosition: number;
  isMuted: boolean;
  joinedAt: number;
}

export interface FileAttachment {
  id: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
}

export interface EncryptedMessage {
  id: string;
  channelId: string | null;
  dmThreadId: string | null;
  senderId: string;
  senderUsername: string;
  senderDisplayName: string;
  senderAvatarUrl: string | null;
  senderRoleColor: string | null;
  senderRoleName: string | null;
  ciphertext: string;
  iv: string;
  isEncrypted: boolean;
  attachment: FileAttachment | null;
  editedAt: number | null;
  createdAt: number;
  decryptedText?: string;
}

export interface DmThread {
  peerId: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
  customStatus: string;
  statusMode: string;
  isOnline: boolean;
  publicKeyJwk: string;
}

export interface FriendPeer {
  id: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
  customStatus: string;
  statusMode: string;
  publicKeyJwk: string;
  isOnline: boolean;
}

export interface FriendshipItem {
  friendshipId: string;
  status: string;
  createdAt: number;
  peer: FriendPeer;
}

export interface NotificationItem {
  id: string;
  type: string;
  title: string;
  body: string;
  linkTarget: {
    view?: 'server' | 'dm' | 'friends' | 'analytics';
    serverId?: string;
    channelId?: string;
    dmUserId?: string;
  };
  isRead: boolean;
  createdAt: number;
}

export interface VoiceParticipant {
  userId: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
  muted: boolean;
  deafened: boolean;
  speaking: boolean;
}

export interface AuditLogEntry {
  id: string;
  action: string;
  details: string;
  actorName: string;
  actorUsername: string;
  targetName: string | null;
  createdAt: number;
}

export interface BannedMember {
  userId: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
  reason: string;
  createdAt: number;
}

export interface AnalyticsData {
  rangeDays: number;
  summary: {
    totalMessages: number;
    totalFiles: number;
    totalFileBytes: number;
    totalVoiceMinutes: number;
    totalModActions: number;
    activeUsers: number;
    totalRegisteredUsers: number;
    totalServers: number;
    onlineNow: number;
  };
  dailySeries: {
    date: string;
    label: string;
    messages: number;
    files: number;
    voiceMinutes: number;
    activeUsers: number;
  }[];
  hourlyActivity: {
    hour: string;
    count: number;
  }[];
  channelBreakdown: {
    channelId: string;
    channelName: string;
    serverName: string;
    messages: number;
    files: number;
    voiceMinutes: number;
  }[];
  topContributors: {
    userId: string;
    username: string;
    displayName: string;
    avatarUrl: string | null;
    messages: number;
    files: number;
    bytes: number;
    voiceMinutes: number;
  }[];
}
