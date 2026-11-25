import { Clock, RotateCcw, Star, Trash2 } from 'lucide-react';
import { format } from 'date-fns';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { api } from '../lib/api';
import type { EmailItem } from '../lib/types';
import { cn } from '../lib/utils';

const chipTime = (iso: string) => format(new Date(iso), 'EEE h:mm:ss a');

export function EmailRow({ email }: { email: EmailItem }) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const isScheduled = email.status === 'SCHEDULED' || email.status === 'SENDING';

  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: ['emails'] });
    void qc.invalidateQueries({ queryKey: ['me'] });
  };

  const star = useMutation({
    mutationFn: () => api.toggleStar(email.id, !email.starred),
    onError: (err) => toast.error((err as Error).message),
    onSettled: invalidate,
  });

  const cancel = useMutation({
    mutationFn: () => api.cancelEmail(email.id),
    onSuccess: () => toast.success(`Cancelled ${email.toEmail}`),
    onError: (err) => toast.error((err as Error).message),
    onSettled: invalidate,
  });

  const retry = useMutation({
    mutationFn: () => api.retryEmail(email.id),
    onSuccess: () => toast.success(`Re-queued ${email.toEmail}`),
    onError: (err) => toast.error((err as Error).message),
    onSettled: invalidate,
  });

  const remove = useMutation({
    mutationFn: () => api.deleteEmail(email.id),
    onSuccess: () => toast.success(`Deleted ${email.toEmail}`),
    onError: (err) => toast.error((err as Error).message),
    onSettled: invalidate,
  });

  const confirmRemove = () => {
    if (window.confirm(`Delete ${email.toEmail}? This cannot be undone.`)) {
      remove.mutate();
    }
  };

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={() => navigate(`/emails/${email.id}`)}
      onKeyDown={(e) => e.key === 'Enter' && navigate(`/emails/${email.id}`)}
      className="group flex h-11 w-full cursor-pointer items-center gap-3 border-b border-[#F6F7F8] px-3 text-left transition hover:bg-[#FAFBFC] sm:px-5"
    >
      <span className="w-20 shrink-0 truncate text-[12.5px] font-medium text-ink-900 sm:w-[104px]">
        To: {email.toName?.trim() || email.toEmail.split('@')[0]}
      </span>

      <span className="w-[112px] shrink-0 overflow-hidden sm:w-[132px]">
        {isScheduled ? (
          <span className="inline-flex h-[22px] max-w-full items-center gap-1 whitespace-nowrap rounded-[5px] bg-[#FDF1E6] px-1.5 text-[11px] font-medium text-[#C2410C]">
            <Clock className="h-[10px] w-[10px] shrink-0" />
            {chipTime(email.scheduledAt)}
          </span>
        ) : email.status === 'FAILED' ? (
          <span className="text-[11px] font-medium text-red-600">
            Failed · {email.sentAt ? format(new Date(email.sentAt), 'h:mm a') : '—'}
          </span>
        ) : (
          <span className="text-[11px] text-ink-700">
            Sent{email.sentAt ? ` · ${format(new Date(email.sentAt), 'h:mm a')}` : ''}
          </span>
        )}
      </span>

      <span className="shrink-0 truncate text-[12.5px] font-semibold text-ink-900">
        {email.subject}
      </span>

      <span className="hidden min-w-0 flex-1 truncate text-[12.5px] text-ink-400 md:block">
        {email.preview}
      </span>

      <div
        className="ml-1 flex shrink-0 items-center gap-0.5"
        onClick={(e) => e.stopPropagation()}
      >
        {/* hover actions */}
        <div className="hidden items-center gap-0.5 group-hover:flex">
          {isScheduled && (
            <button
              onClick={() => cancel.mutate()}
              title="Cancel this email"
              className="grid h-7 w-7 place-items-center rounded text-ink-400 hover:bg-[#F3F4F6] hover:text-red-600"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          )}
          {email.status === 'FAILED' && (
            <button
              onClick={() => retry.mutate()}
              title="Retry sending"
              className="grid h-7 w-7 place-items-center rounded text-ink-400 hover:bg-[#F3F4F6] hover:text-brand-700"
            >
              <RotateCcw className="h-3.5 w-3.5" />
            </button>
          )}
          {!isScheduled && (
            <button
              onClick={confirmRemove}
              title="Delete permanently"
              className="grid h-7 w-7 place-items-center rounded text-ink-400 hover:bg-[#F3F4F6] hover:text-red-600"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        <button
          onClick={() => star.mutate()}
          aria-label={email.starred ? 'Unstar email' : 'Star email'}
          className={cn(
            'grid h-7 w-7 place-items-center rounded transition',
            email.starred
              ? 'text-amber-400'
              : 'text-[#D1D5DB] opacity-0 group-hover:opacity-100 hover:text-amber-400',
          )}
        >
          <Star className={cn('h-3.5 w-3.5', email.starred && 'fill-current')} />
        </button>
      </div>
    </div>
  );
}
