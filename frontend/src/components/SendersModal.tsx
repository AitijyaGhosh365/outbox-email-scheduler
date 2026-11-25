import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Plus, Star, Trash2, X } from 'lucide-react';
import { toast } from 'sonner';
import { api } from '../lib/api';
import { useMe } from './Sidebar';
import { Button } from './ui';
import { cn } from '../lib/utils';
import type { Sender } from '../lib/types';

export function SendersModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { data: me } = useMe();
  const qc = useQueryClient();
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [hourlyLimit, setHourlyLimit] = useState('');

  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: ['me'] });
  };

  const add = useMutation({
    mutationFn: () =>
      api.createSender({
        email: email.trim().toLowerCase(),
        name: name.trim(),
        hourlyLimit: hourlyLimit ? Number(hourlyLimit) : undefined,
      }),
    onSuccess: () => {
      toast.success(`Added sender ${email.trim().toLowerCase()}`);
      setEmail('');
      setName('');
      setHourlyLimit('');
      invalidate();
    },
    onError: (err) => toast.error((err as Error).message),
  });

  const setDefault = useMutation({
    mutationFn: (id: string) => api.updateSender(id, { isDefault: true }),
    onSuccess: () => {
      toast.success('Default sender updated');
      invalidate();
    },
    onError: (err) => toast.error((err as Error).message),
  });

  const remove = useMutation({
    mutationFn: (id: string) => api.deleteSender(id),
    onSuccess: () => {
      toast.success('Sender removed');
      invalidate();
    },
    onError: (err) => toast.error((err as Error).message),
  });

  if (!open) return null;

  const senders: Sender[] = me?.senders ?? [];

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/25 p-4" onClick={onClose}>
      <div
        className="w-full max-w-[400px] rounded-xl border border-line bg-white shadow-pop"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-[#F3F4F6] px-4 py-3">
          <h2 className="text-[14px] font-semibold text-ink-900">Senders</h2>
          <button onClick={onClose} className="icon-btn" aria-label="Close">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="max-h-[260px] overflow-y-auto p-2">
          {senders.map((s) => (
            <div
              key={s.id}
              className="flex items-center gap-2 rounded-lg px-2 py-2 hover:bg-[#FAFBFC]"
            >
              <div className="min-w-0 flex-1">
                <div className="truncate text-[12.5px] font-medium text-ink-900">
                  {s.email}
                  {s.isDefault && (
                    <span className="ml-1.5 rounded bg-brand-50 px-1.5 py-0.5 text-[9.5px] font-semibold text-brand-700">
                      DEFAULT
                    </span>
                  )}
                </div>
                <div className="truncate text-[10.5px] text-ink-400">
                  {s.name}
                  {s.hourlyLimit ? ` · cap ${s.hourlyLimit}/h` : ' · env cap'}
                </div>
              </div>
              {!s.isDefault && (
                <button
                  title="Make default"
                  onClick={() => setDefault.mutate(s.id)}
                  className="grid h-7 w-7 place-items-center rounded text-ink-400 hover:bg-[#F3F4F6] hover:text-brand-700"
                >
                  <Star className="h-3.5 w-3.5" />
                </button>
              )}
              <button
                title="Remove"
                disabled={senders.length <= 1}
                onClick={() => {
                  if (window.confirm(`Remove ${s.email}?`)) remove.mutate(s.id);
                }}
                className="grid h-7 w-7 place-items-center rounded text-ink-400 hover:bg-[#F3F4F6] hover:text-red-600 disabled:opacity-30"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
          {senders.length === 0 && (
            <p className="px-2 py-6 text-center text-[11.5px] text-ink-400">
              No senders yet — add one below.
            </p>
          )}
        </div>

        <div className="border-t border-[#F3F4F6] p-3">
          <div className="mb-1 text-[9px] font-semibold uppercase tracking-[0.12em] text-ink-400">
            Add sender
          </div>
          <div className="space-y-2">
            <input
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="sender@domain.com"
              className="field h-8 text-[12px]"
            />
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Display name"
              className="field h-8 text-[12px]"
            />
            <div className="flex items-center gap-2">
              <input
                value={hourlyLimit}
                onChange={(e) => setHourlyLimit(e.target.value.replace(/\D/g, '').slice(0, 6))}
                placeholder="Hourly cap (optional)"
                className="field h-8 flex-1 text-[12px]"
              />
              <Button
                size="sm"
                className="h-8 rounded-full px-3"
                loading={add.isPending}
                disabled={!email.includes('@') || !name.trim()}
                onClick={() => add.mutate()}
              >
                <Plus className="h-3.5 w-3.5" /> Add
              </Button>
            </div>
          </div>
        </div>

        <div className="border-t border-[#F3F4F6] px-4 py-2 text-[10px] leading-relaxed text-ink-400">
          Emails for this user are sent from the sender you pick in Compose. The default is used
          when none is chosen. The per-sender hourly cap can only lower{' '}
          <code>MAX_EMAILS_PER_HOUR</code>.
        </div>
      </div>
    </div>
  );
}

export function SenderSelectRow({
  value,
  onChange,
}: {
  value: string;
  onChange: (id: string) => void;
}) {
  const { data: me } = useMe();
  const [open, setOpen] = useState(false);

  return (
    <div className="flex items-center gap-1.5">
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={cn('h-8 appearance-none rounded-md bg-[#F5F6F7] pl-2.5 pr-7 text-[12px] text-ink-900 outline-none focus:ring-2 focus:ring-brand-200')}
      >
        {(me?.senders ?? []).map((s) => (
          <option key={s.id} value={s.id}>
            {s.email}
          </option>
        ))}
      </select>
      <button
        onClick={() => setOpen(true)}
        className="inline-flex h-8 items-center gap-1 rounded-md px-2 text-[11.5px] font-medium text-brand-700 hover:bg-brand-50"
      >
        Manage
      </button>
      <SendersModal open={open} onClose={() => setOpen(false)} />
    </div>
  );
}
