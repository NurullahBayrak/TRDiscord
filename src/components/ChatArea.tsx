import { useEffect, useRef, useState, type DragEvent, type FormEvent } from 'react';
import {
  Bell,
  Check,
  Download,
  Edit3,
  File as FileIcon,
  Hash,
  Lock,
  Menu,
  Paperclip,
  PhoneCall,
  Search,
  Send,
  ShieldCheck,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import {
  downloadProtectedFile,
  fetchProtectedBlobUrl,
  uploadFileWithProgress,
} from '../lib/api';
import { formatBytes, formatTime } from '../lib/format';
import type { EncryptedMessage, FileAttachment } from '../types';
import { Avatar } from './Avatar';

interface ProtectedImagePreviewProps {
  fileId: string;
  alt: string;
}

function ProtectedImagePreview({ fileId, alt }: ProtectedImagePreviewProps) {
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    let created: string | null = null;
    fetchProtectedBlobUrl(fileId)
      .then((url) => {
        created = url;
        if (active) setBlobUrl(url);
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
      if (created) URL.revokeObjectURL(created);
    };
  }, [fileId]);

  if (failed || !blobUrl) {
    return null;
  }

  return (
    <img
      src={blobUrl}
      alt={alt}
      referrerPolicy="no-referrer"
      className="mt-2 max-h-72 rounded-xl border border-slate-200 dark:border-slate-800 object-contain bg-slate-100 dark:bg-[#0B0D12]"
    />
  );
}

interface ChatAreaProps {
  title: string;
  subtitle?: string;
  isDm: boolean;
  serverId?: string;
  channelId?: string;
  currentUserId: string;
  canManageMessages: boolean;
  isMutedInServer: boolean;
  e2eeFingerprint: string;
  messages: EncryptedMessage[];
  typingUsers: string[];
  unreadNotifications: number;
  showMembersDrawer: boolean;
  onToggleMobileNav: () => void;
  onToggleNotifications: () => void;
  onToggleMembersDrawer: () => void;
  onStartDirectCall?: () => void;
  onSendMessage: (text: string, attachment: FileAttachment | null) => Promise<void>;
  onEditMessage: (messageId: string, newText: string) => Promise<void>;
  onDeleteMessage: (messageId: string) => Promise<void>;
  onTyping: () => void;
}

export function ChatArea({
  title,
  subtitle,
  isDm,
  serverId,
  channelId,
  currentUserId,
  canManageMessages,
  isMutedInServer,
  e2eeFingerprint,
  messages,
  typingUsers,
  unreadNotifications,
  showMembersDrawer,
  onToggleMobileNav,
  onToggleNotifications,
  onToggleMembersDrawer,
  onStartDirectCall,
  onSendMessage,
  onEditMessage,
  onDeleteMessage,
  onTyping,
}: ChatAreaProps) {
  const [draft, setDraft] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [showE2eeInfo, setShowE2eeInfo] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState('');
  const [pendingAttachment, setPendingAttachment] = useState<FileAttachment | null>(null);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [sending, setSending] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, channelId, title]);

  const filteredMessages = searchQuery.trim()
    ? messages.filter((m) =>
        (m.decryptedText || '').toLowerCase().includes(searchQuery.trim().toLowerCase()) ||
        m.senderDisplayName.toLowerCase().includes(searchQuery.trim().toLowerCase())
      )
    : messages;

  async function handleFileSelected(file: File) {
    setUploadError(null);
    setUploadProgress(0);
    try {
      const uploaded = await uploadFileWithProgress(
        file,
        { serverId, channelId },
        (pct) => setUploadProgress(pct)
      );
      setPendingAttachment(uploaded);
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Dosya yüklenemedi.');
    } finally {
      setUploadProgress(null);
    }
  }

  function handleDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file && !isMutedInServer) {
      handleFileSelected(file);
    }
  }

  async function handleSubmit(e?: FormEvent) {
    if (e) e.preventDefault();
    if (isMutedInServer || sending) return;
    const text = draft.trim();
    if (!text && !pendingAttachment) return;

    setSending(true);
    try {
      await onSendMessage(text || `[Dosya: ${pendingAttachment?.originalName}]`, pendingAttachment);
      setDraft('');
      setPendingAttachment(null);
    } finally {
      setSending(false);
    }
  }

  async function handleSaveEdit(messageId: string) {
    const trimmed = editingText.trim();
    if (!trimmed) return;
    await onEditMessage(messageId, trimmed);
    setEditingId(null);
    setEditingText('');
  }

  return (
    <div
      className="relative flex-1 flex flex-col min-w-0 bg-white dark:bg-[#11141C]"
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={handleDrop}
    >
      {dragging && (
        <div className="absolute inset-0 z-30 bg-indigo-600/15 backdrop-blur-xs border-2 border-dashed border-indigo-500 flex items-center justify-center pointer-events-none">
          <div className="px-6 py-4 rounded-xl bg-white dark:bg-[#161A24] border border-slate-200 dark:border-slate-700 text-center shadow-lg">
            <Paperclip className="w-7 h-7 text-indigo-500 mx-auto mb-2" />
            <p className="text-sm font-semibold text-slate-900 dark:text-white">
              Dosyayı Paylaşmak İçin Bırakın
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              Sınırsız boyut desteği · Doğrudan sunucu akışı
            </p>
          </div>
        </div>
      )}

      {/* Top Header */}
      <header className="h-14 shrink-0 px-3 sm:px-5 border-b border-slate-200 dark:border-slate-800/80 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={onToggleMobileNav}
            aria-label="Menüyü Aç"
            className="lg:hidden p-2 -ml-1 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <Menu className="w-5 h-5" />
          </button>

          {isDm ? (
            <span className="text-sm font-bold text-indigo-500 shrink-0">@</span>
          ) : (
            <Hash className="w-4 h-4 text-slate-400 shrink-0" />
          )}

          <div className="min-w-0">
            <div className="flex items-center gap-2.5">
              <h1 className="font-display font-semibold text-sm sm:text-base text-slate-900 dark:text-white truncate">
                {title}
              </h1>
              <button
                type="button"
                onClick={() => setShowE2eeInfo((v) => !v)}
                title="Uçtan uca şifreleme doğrulaması"
                className="hidden sm:inline-flex items-center gap-1 text-[11px] font-medium text-emerald-600 dark:text-emerald-400 hover:underline whitespace-nowrap shrink-0"
              >
                <Lock className="w-3 h-3" />
                <span>Şifreli</span>
              </button>
            </div>
            {subtitle && (
              <p className="hidden md:block text-xs text-slate-500 dark:text-slate-400 truncate">
                {subtitle}
              </p>
            )}
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {searchOpen && (
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Mesajlarda ara..."
              autoFocus
              className="w-36 sm:w-52 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0D12] text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          )}
          <button
            type="button"
            onClick={() => {
              setSearchOpen((v) => !v);
              setSearchQuery('');
            }}
            title="Mesajlarda ara"
            className="p-2 rounded-lg text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          >
            <Search className="w-4 h-4" />
          </button>

          {isDm && onStartDirectCall && (
            <button
              type="button"
              onClick={onStartDirectCall}
              title="Sesli Arama Başlat"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold transition-colors whitespace-nowrap"
            >
              <PhoneCall className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Sesli Ara</span>
            </button>
          )}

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

          {!isDm && (
            <button
              type="button"
              onClick={onToggleMembersDrawer}
              title="Üye Listesi"
              className={`p-2 rounded-lg transition-colors ${
                showMembersDrawer
                  ? 'bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-white'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <Users className="w-4 h-4" />
            </button>
          )}
        </div>
      </header>

      {showE2eeInfo && (
        <div className="px-4 py-2.5 bg-emerald-50 dark:bg-emerald-950/30 border-b border-emerald-200 dark:border-emerald-900/50 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 text-emerald-800 dark:text-emerald-300">
            <ShieldCheck className="w-4 h-4 shrink-0" />
            <span>
              Uçtan Uca Şifreleme Etkin ({isDm ? 'ECDH P-256 + AES-256-GCM' : 'Kanal Anahtarı · AES-256-GCM'})
            </span>
          </div>
          <div className="flex items-center gap-3">
            <span className="font-mono text-[11px] text-emerald-700 dark:text-emerald-400 tabular-nums">
              Parmak İzi: {e2eeFingerprint}
            </span>
            <button
              type="button"
              onClick={() => setShowE2eeInfo(false)}
              className="text-emerald-700 dark:text-emerald-400 hover:underline"
            >
              Gizle
            </button>
          </div>
        </div>
      )}

      {/* Messages List */}
      <div className="flex-1 overflow-y-auto px-3 sm:px-5 py-4 space-y-1">
        {filteredMessages.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-full text-center py-12 px-4">
            <div className="w-12 h-12 rounded-2xl bg-slate-100 dark:bg-[#161A24] border border-slate-200 dark:border-slate-800 flex items-center justify-center mb-3">
              <Lock className="w-5 h-5 text-indigo-500" />
            </div>
            <h3 className="font-display font-semibold text-base text-slate-900 dark:text-white">
              {searchQuery ? 'Eşleşen mesaj bulunamadı' : `${isDm ? title : `#${title}`} kanalına hoş geldiniz`}
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-md">
              {searchQuery
                ? 'Farklı bir arama terimi deneyin.'
                : 'Bu alandaki tüm iletiler cihazınızda şifrelenerek gerçek zamanlı olarak senkronize edilir.'}
            </p>
          </div>
        ) : (
          filteredMessages.map((msg, idx) => {
            const prev = idx > 0 ? filteredMessages[idx - 1] : null;
            const grouped =
              prev &&
              prev.senderId === msg.senderId &&
              msg.createdAt - prev.createdAt < 5 * 60_000;
            const isAuthor = msg.senderId === currentUserId;
            const canDelete = isAuthor || canManageMessages;
            const isEditing = editingId === msg.id;

            return (
              <div
                key={msg.id}
                className={`group relative flex items-start gap-3 px-2.5 py-1 rounded-lg hover:bg-slate-50 dark:hover:bg-[#161A24]/80 transition-colors ${
                  grouped ? 'mt-0.5' : 'mt-3 pt-2'
                }`}
              >
                {grouped ? (
                  <div className="w-9 shrink-0 text-[10px] text-slate-400 opacity-0 group-hover:opacity-100 text-right pr-1 pt-1 font-mono tabular-nums select-none">
                    {formatTime(msg.createdAt)}
                  </div>
                ) : (
                  <Avatar
                    src={msg.senderAvatarUrl}
                    name={msg.senderDisplayName}
                    size="md"
                    className="mt-0.5"
                  />
                )}

                <div className="min-w-0 flex-1">
                  {!grouped && (
                    <div className="flex flex-wrap items-baseline gap-2 mb-0.5">
                      <span
                        className="text-sm font-semibold"
                        style={msg.senderRoleColor ? { color: msg.senderRoleColor } : undefined}
                      >
                        {msg.senderDisplayName}
                      </span>
                      {msg.senderRoleName && (
                        <span className="text-[11px] text-slate-500 dark:text-slate-400">
                          · {msg.senderRoleName}
                        </span>
                      )}
                      <span className="text-[11px] text-slate-400 font-mono tabular-nums">
                        {formatTime(msg.createdAt)}
                      </span>
                    </div>
                  )}

                  {isEditing ? (
                    <div className="mt-1 flex items-center gap-2">
                      <input
                        type="text"
                        value={editingText}
                        onChange={(e) => setEditingText(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') handleSaveEdit(msg.id);
                          if (e.key === 'Escape') setEditingId(null);
                        }}
                        autoFocus
                        className="flex-1 px-3 py-1.5 rounded-lg border border-indigo-500 bg-white dark:bg-[#0B0D12] text-sm focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => handleSaveEdit(msg.id)}
                        className="p-1.5 rounded-lg bg-indigo-600 text-white hover:bg-indigo-700"
                        title="Kaydet"
                      >
                        <Check className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingId(null)}
                        className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-slate-900 dark:hover:text-white"
                        title="İptal"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  ) : (
                    <p className="text-sm text-slate-800 dark:text-slate-200 whitespace-pre-wrap break-words leading-relaxed">
                      {msg.decryptedText ?? 'Şifre çözülüyor...'}
                      {msg.editedAt && (
                        <span className="ml-1.5 text-[11px] text-slate-400">(düzenlendi)</span>
                      )}
                    </p>
                  )}

                  {msg.attachment && (
                    <div className="mt-2 max-w-md">
                      {msg.attachment.mimeType.startsWith('image/') && (
                        <ProtectedImagePreview
                          fileId={msg.attachment.id}
                          alt={msg.attachment.originalName}
                        />
                      )}
                      <div className="mt-1.5 flex items-center justify-between gap-3 px-3 py-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0D12]">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <FileIcon className="w-4 h-4 text-indigo-500 shrink-0" />
                          <div className="min-w-0">
                            <p className="text-xs font-medium text-slate-900 dark:text-white truncate">
                              {msg.attachment.originalName}
                            </p>
                            <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                              {formatBytes(msg.attachment.sizeBytes)}
                            </p>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            downloadProtectedFile(msg.attachment!.id, msg.attachment!.originalName)
                          }
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-200/60 dark:hover:bg-slate-800 transition-colors shrink-0"
                        >
                          <Download className="w-3.5 h-3.5" />
                          <span>İndir</span>
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                {/* Hover / Focus Actions */}
                {(isAuthor || canDelete) && !isEditing && (
                  <div className="opacity-0 group-hover:opacity-100 focus-within:opacity-100 flex items-center gap-1 bg-white dark:bg-[#1B202C] border border-slate-200 dark:border-slate-700 rounded-lg p-0.5 shadow-sm transition-opacity">
                    {isAuthor && (
                      <button
                        type="button"
                        onClick={() => {
                          setEditingId(msg.id);
                          setEditingText(msg.decryptedText || '');
                        }}
                        title="Mesajı Düzenle"
                        className="p-1.5 rounded-md text-slate-500 hover:text-indigo-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                    )}
                    {canDelete && (
                      <button
                        type="button"
                        onClick={() => onDeleteMessage(msg.id)}
                        title="Mesajı Sil"
                        className="p-1.5 rounded-md text-slate-500 hover:text-rose-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })
        )}
        <div ref={endRef} />
      </div>

      {/* Typing Indicator + Composer */}
      <div className="shrink-0 px-3 sm:px-5 pb-4 pt-2 border-t border-slate-100 dark:border-slate-800/60">
        {typingUsers.length > 0 && (
          <p className="text-[11px] text-slate-500 dark:text-slate-400 mb-1.5 truncate">
            {typingUsers.join(', ')} yazıyor...
          </p>
        )}

        {uploadProgress !== null && (
          <div className="mb-2 px-3 py-2 rounded-lg bg-slate-100 dark:bg-[#161A24] border border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs">
            <span className="text-slate-700 dark:text-slate-300">Dosya aktarılıyor...</span>
            <span className="font-mono font-semibold text-indigo-600 dark:text-indigo-400 tabular-nums">
              %{uploadProgress}
            </span>
          </div>
        )}

        {uploadError && (
          <div className="mb-2 px-3 py-2 rounded-lg bg-rose-500/10 border border-rose-500/30 text-xs text-rose-500 flex items-center justify-between">
            <span>{uploadError}</span>
            <button type="button" onClick={() => setUploadError(null)}>
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {pendingAttachment && (
          <div className="mb-2 px-3 py-2 rounded-lg bg-indigo-50 dark:bg-indigo-950/30 border border-indigo-200 dark:border-indigo-900/50 flex items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 min-w-0">
              <FileIcon className="w-4 h-4 text-indigo-500 shrink-0" />
              <span className="truncate font-medium text-slate-800 dark:text-slate-200">
                {pendingAttachment.originalName}
              </span>
              <span className="text-slate-500 font-mono tabular-nums shrink-0">
                {formatBytes(pendingAttachment.sizeBytes)}
              </span>
            </div>
            <button
              type="button"
              onClick={() => setPendingAttachment(null)}
              className="text-slate-500 hover:text-rose-500"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        <form onSubmit={handleSubmit} className="flex items-end gap-2">
          <input
            ref={fileInputRef}
            type="file"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) handleFileSelected(f);
              e.target.value = '';
            }}
          />

          <button
            type="button"
            disabled={isMutedInServer}
            onClick={() => fileInputRef.current?.click()}
            title="Sınırsız Dosya Ekle"
            className="p-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0D12] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 transition-colors shrink-0"
          >
            <Paperclip className="w-4 h-4" />
          </button>

          <textarea
            rows={1}
            disabled={isMutedInServer}
            value={draft}
            onChange={(e) => {
              setDraft(e.target.value);
              onTyping();
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                handleSubmit();
              }
            }}
            placeholder={
              isMutedInServer
                ? 'Bu sunucuda susturulduğunuz için mesaj gönderemezsiniz.'
                : `${isDm ? title : `#${title}`} kanalına uçtan uca şifreli mesaj yazın...`
            }
            className="flex-1 resize-none px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0D12] text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500 disabled:opacity-50"
          />

          <button
            type="submit"
            disabled={isMutedInServer || sending || (!draft.trim() && !pendingAttachment)}
            title="Gönder"
            className="p-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-40 text-white transition-colors shrink-0"
          >
            <Send className="w-4 h-4" />
          </button>
        </form>
      </div>
    </div>
  );
}
