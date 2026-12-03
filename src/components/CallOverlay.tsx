import { Headphones, HeadphoneOff, Mic, MicOff, Phone, PhoneOff } from 'lucide-react';
import type { ActiveCallState } from '../hooks/useWebRtcVoice';
import { formatDuration } from '../lib/format';
import { Avatar } from './Avatar';

interface CallOverlayProps {
  activeCall: ActiveCallState | null;
  callSeconds: number;
  micMuted: boolean;
  deafened: boolean;
  hasMic: boolean;
  onToggleMic: () => void;
  onToggleDeafen: () => void;
  onAccept: () => void;
  onRejectOrEnd: () => void;
}

export function CallOverlay({
  activeCall,
  callSeconds,
  micMuted,
  deafened,
  hasMic,
  onToggleMic,
  onToggleDeafen,
  onAccept,
  onRejectOrEnd,
}: CallOverlayProps) {
  if (!activeCall) return null;

  return (
    <div className="fixed bottom-4 right-4 z-50 w-80 max-w-[calc(100vw-2rem)] rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#161A24] p-4 shadow-2xl">
      <div className="flex items-center gap-3">
        <Avatar
          src={activeCall.peerAvatar}
          name={activeCall.peerName}
          size="lg"
          speaking={activeCall.status === 'connected'}
        />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">
            {activeCall.peerName}
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
            {activeCall.status === 'ringing'
              ? activeCall.direction === 'incoming'
                ? 'Gelen sesli arama...'
                : 'Çalıyor...'
              : `Bağlı · ${formatDuration(callSeconds)}`}
          </p>
          {!hasMic && (
            <p className="text-[11px] text-amber-500 mt-0.5">
              Mikrofon bulunamadı (yalnızca dinleme)
            </p>
          )}
        </div>
      </div>

      <div className="mt-4 flex items-center justify-between gap-2">
        {activeCall.status === 'ringing' && activeCall.direction === 'incoming' ? (
          <>
            <button
              type="button"
              onClick={onAccept}
              className="flex-1 inline-flex items-center justify-center gap-1.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold"
            >
              <Phone className="w-4 h-4" />
              <span>Yanıtla</span>
            </button>
            <button
              type="button"
              onClick={onRejectOrEnd}
              className="flex-1 inline-flex items-center justify-center gap-1.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold"
            >
              <PhoneOff className="w-4 h-4" />
              <span>Reddet</span>
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              onClick={onToggleMic}
              title={micMuted ? 'Mikrofonu Aç' : 'Mikrofonu Kapat'}
              className={`p-2.5 rounded-xl border text-xs transition-colors ${
                micMuted
                  ? 'border-rose-500/40 bg-rose-500/10 text-rose-500'
                  : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              {micMuted ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={onToggleDeafen}
              title={deafened ? 'Sağırlaştırmayı Kapat' : 'Sağırlaştır'}
              className={`p-2.5 rounded-xl border text-xs transition-colors ${
                deafened
                  ? 'border-rose-500/40 bg-rose-500/10 text-rose-500'
                  : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              {deafened ? <HeadphoneOff className="w-4 h-4" /> : <Headphones className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={onRejectOrEnd}
              className="flex-1 inline-flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold"
            >
              <PhoneOff className="w-4 h-4" />
              <span>Sonlandır</span>
            </button>
          </>
        )}
      </div>
    </div>
  );
}
