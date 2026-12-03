import { useState } from 'react';
import { getInitials } from '../lib/format';

interface AvatarProps {
  src?: string | null;
  name: string;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  status?: 'online' | 'idle' | 'dnd' | 'offline' | null;
  speaking?: boolean;
  className?: string;
}

const SIZE_MAP = {
  xs: 'w-6 h-6 text-[10px]',
  sm: 'w-8 h-8 text-xs',
  md: 'w-9 h-9 text-xs',
  lg: 'w-11 h-11 text-sm',
  xl: 'w-20 h-20 text-xl',
};

const STATUS_COLOR = {
  online: 'bg-emerald-500',
  idle: 'bg-amber-500',
  dnd: 'bg-rose-500',
  offline: 'bg-slate-400',
};

export function Avatar({
  src,
  name,
  size = 'md',
  status = null,
  speaking = false,
  className = '',
}: AvatarProps) {
  const [failed, setFailed] = useState(false);

  return (
    <div
      className={`relative inline-flex shrink-0 items-center justify-center rounded-full select-none ${
        SIZE_MAP[size]
      } ${speaking ? 'ring-2 ring-emerald-500 ring-offset-2 ring-offset-white dark:ring-offset-[#11141C]' : ''} ${className}`}
    >
      {src && !failed ? (
        <img
          src={src}
          alt={name}
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
          className="h-full w-full rounded-full object-cover bg-slate-200 dark:bg-slate-800"
        />
      ) : (
        <div className="flex h-full w-full items-center justify-center rounded-full bg-indigo-600/90 font-semibold text-white">
          {getInitials(name)}
        </div>
      )}

      {status && (
        <span
          title={
            status === 'online'
              ? 'Çevrimiçi'
              : status === 'idle'
                ? 'Boşta'
                : status === 'dnd'
                  ? 'Rahatsız Etmeyin'
                  : 'Çevrimdışı'
          }
          className={`absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full border-2 border-white dark:border-[#11141C] ${
            STATUS_COLOR[status]
          }`}
        />
      )}
    </div>
  );
}
