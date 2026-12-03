import { Bell, CheckCheck, Trash2, X, UserPlus, MessageSquare, ShieldAlert, PhoneCall, Award } from 'lucide-react';
import { formatDateTime } from '../lib/format';
import type { NotificationItem } from '../types';

interface NotificationPanelProps {
  open: boolean;
  notifications: NotificationItem[];
  onClose: () => void;
  onMarkRead: (id: string) => void;
  onMarkAllRead: () => void;
  onClearAll: () => void;
  onNavigate: (target: NotificationItem['linkTarget']) => void;
}

export function NotificationPanel({
  open,
  notifications,
  onClose,
  onMarkRead,
  onMarkAllRead,
  onClearAll,
  onNavigate,
}: NotificationPanelProps) {
  if (!open) return null;

  const unreadCount = notifications.filter((n) => !n.isRead).length;

  function renderIcon(type: string) {
    switch (type) {
      case 'friend_request':
      case 'friend_accepted':
        return <UserPlus className="w-4 h-4 text-emerald-500" />;
      case 'dm':
        return <MessageSquare className="w-4 h-4 text-indigo-500" />;
      case 'moderation':
        return <ShieldAlert className="w-4 h-4 text-rose-500" />;
      case 'voice_call':
        return <PhoneCall className="w-4 h-4 text-amber-500" />;
      case 'role_assigned':
        return <Award className="w-4 h-4 text-indigo-400" />;
      default:
        return <Bell className="w-4 h-4 text-slate-400" />;
    }
  }

  return (
    <aside className="fixed inset-y-0 right-0 z-40 w-full sm:w-96 bg-white dark:bg-[#11141C] border-l border-slate-200 dark:border-slate-800 flex flex-col shadow-xl">
      <div className="flex items-center justify-between px-4 py-3.5 border-b border-slate-200 dark:border-slate-800">
        <div>
          <h2 className="font-display font-semibold text-sm text-slate-900 dark:text-white">
            Bildirim Merkezi
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {unreadCount > 0 ? `${unreadCount} okunmamış bildirim` : 'Tüm bildirimler okundu'}
          </p>
        </div>
        <div className="flex items-center gap-1">
          {unreadCount > 0 && (
            <button
              type="button"
              onClick={onMarkAllRead}
              title="Tümünü okundu işaretle"
              className="p-2 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            >
              <CheckCheck className="w-4 h-4" />
            </button>
          )}
          {notifications.length > 0 && (
            <button
              type="button"
              onClick={onClearAll}
              title="Bildirimleri temizle"
              className="p-2 rounded-lg text-slate-500 hover:text-rose-600 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Kapat"
            className="p-2 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/70">
        {notifications.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-64 px-6 text-center">
            <Bell className="w-8 h-8 text-slate-300 dark:text-slate-700 mb-3" />
            <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
              Henüz bildirim yok
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-500 mt-1">
              Yeni arkadaşlık istekleri, direkt mesajlar ve moderasyon uyarıları burada görünür.
            </p>
          </div>
        ) : (
          notifications.map((n) => (
            <button
              key={n.id}
              type="button"
              onClick={() => {
                if (!n.isRead) onMarkRead(n.id);
                if (n.linkTarget && n.linkTarget.view) {
                  onNavigate(n.linkTarget);
                  onClose();
                }
              }}
              className={`w-full text-left px-4 py-3.5 flex items-start gap-3 transition-colors hover:bg-slate-50 dark:hover:bg-slate-800/40 ${
                !n.isRead ? 'bg-indigo-50/50 dark:bg-indigo-950/20' : ''
              }`}
            >
              <div className="mt-0.5 shrink-0">{renderIcon(n.type)}</div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <span
                    className={`text-xs font-semibold truncate ${
                      !n.isRead ? 'text-slate-900 dark:text-white' : 'text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    {n.title}
                  </span>
                  <span className="text-[11px] text-slate-400 tabular-nums shrink-0">
                    {formatDateTime(n.createdAt)}
                  </span>
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-400 mt-1 leading-relaxed">
                  {n.body}
                </p>
              </div>
            </button>
          ))
        )}
      </div>
    </aside>
  );
}
