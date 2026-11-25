import { useEffect, useRef, useState } from 'react';
import { Check, RotateCw, Search, SlidersHorizontal } from 'lucide-react';
import { IconButton } from './ui';
import { cn } from '../lib/utils';
import type { Sender } from '../lib/types';

export function SearchHeader({
  value,
  onChange,
  onRefresh,
  refreshing,
  placeholder = 'Search',
  senders,
  senderId,
  onSenderChange,
}: {
  value: string;
  onChange: (v: string) => void;
  onRefresh?: () => void;
  refreshing?: boolean;
  placeholder?: string;
  senders?: Sender[];
  senderId?: string | null;
  onSenderChange?: (id: string | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);

  return (
    <div className="flex h-[52px] shrink-0 items-center gap-2 border-b border-[#F3F4F6] px-3 sm:px-5">
      <div className="relative w-full max-w-[420px]">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-400" />
        <input
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          className="h-8 w-full rounded-full bg-[#F5F6F7] pl-8 pr-3 text-[12.5px] text-ink-900 outline-none placeholder:text-ink-400 focus:ring-2 focus:ring-brand-200"
        />
      </div>

      <div className="ml-auto flex items-center gap-1">
        <div className="relative" ref={boxRef}>
          <IconButton
            label="Filters"
            onClick={() => setOpen((v) => !v)}
            className={cn(senderId && 'text-brand-700')}
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
          </IconButton>

          {open && (
            <div className="absolute right-0 top-9 z-30 w-[220px] rounded-lg border border-line bg-white p-2 shadow-pop">
              <div className="mb-1 px-1 text-[9px] font-semibold uppercase tracking-[0.12em] text-ink-400">
                Sender
              </div>
              <FilterOption
                label="All senders"
                active={!senderId}
                onClick={() => {
                  onSenderChange?.(null);
                  setOpen(false);
                }}
              />
              {(senders ?? []).map((s) => (
                <FilterOption
                  key={s.id}
                  label={s.email}
                  active={senderId === s.id}
                  onClick={() => {
                    onSenderChange?.(s.id);
                    setOpen(false);
                  }}
                />
              ))}
            </div>
          )}
        </div>

        <IconButton label="Refresh" onClick={onRefresh}>
          <RotateCw className={cn('h-3.5 w-3.5', refreshing && 'animate-spin')} />
        </IconButton>
      </div>
    </div>
  );
}

function FilterOption({
  label,
  active,
  onClick,
}: {
  label: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      className={cn(
        'flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[11.5px] transition',
        active ? 'bg-brand-50 font-medium text-brand-700' : 'text-ink-700 hover:bg-[#F7F8F9]',
      )}
    >
      <span className="w-3 shrink-0">{active && <Check className="h-3 w-3" />}</span>
      <span className="truncate">{label}</span>
    </button>
  );
}
