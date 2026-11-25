import { useQuery } from '@tanstack/react-query';
import { useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Clock, ExternalLink, Reply, Star, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { api } from '../lib/api';
import { IconButton, Spinner } from '../components/ui';
import { formatDateTime, initials, statusLabel } from '../lib/utils';

export default function EmailDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();

  const { data: email, isLoading, isError, error } = useQuery({
    queryKey: ['email', id],
    queryFn: () => api.getEmail(id!),
    enabled: Boolean(id),
  });

  if (isLoading) {
    return (
      <div className="grid h-full place-items-center">
        <Spinner />
      </div>
    );
  }

  if (isError || !email) {
    return (
      <div className="grid h-full place-items-center text-center">
        <div>
          <p className="text-[13px] text-red-600">{(error as Error)?.message ?? 'Email not found'}</p>
          <button onClick={() => navigate(-1)} className="mt-3 text-[12px] text-brand-700">
            Go back
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col">
      <div className="flex h-[52px] shrink-0 items-center gap-2 px-3 sm:px-5">
        <IconButton label="Back" onClick={() => navigate(-1)}>
          <ArrowLeft className="h-4 w-4" />
        </IconButton>
        <h1 className="max-w-[520px] truncate text-[19px] font-medium tracking-tight text-ink-900">
          {email.subject}
        </h1>
        <span className="mx-1 text-[11px] text-ink-400">|</span>
        <span className="truncate text-[11px] text-ink-400">
          {email.messageId ?? email.batchId.slice(0, 12).toUpperCase()}
        </span>

        <div className="ml-auto flex items-center gap-1">
          <IconButton label="Star" onClick={() => toast.success('Starred')}>
            <Star className="h-3.5 w-3.5" />
          </IconButton>
          <IconButton
            label="Delete"
            onClick={() => {
              const isPending = email.status === 'SCHEDULED' || email.status === 'SENDING';
              const action = isPending ? 'Cancel' : 'Delete';
              if (!window.confirm(`${action} this email? ${isPending ? '' : 'This cannot be undone.'}`)) return;
              void (async () => {
                try {
                  if (isPending) {
                    await api.cancelEmail(email.id);
                    toast.success('Email cancelled');
                  } else {
                    await api.deleteEmail(email.id);
                    toast.success('Email deleted');
                  }
                  navigate('/');
                } catch (err) {
                  toast.error((err as Error).message);
                }
              })();
            }}
          >
            <Trash2 className="h-3.5 w-3.5" />
          </IconButton>
          <IconButton label="Reply" onClick={() => navigate('/compose')}>
            <Reply className="h-3.5 w-3.5" />
          </IconButton>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-10 sm:px-5">
        <div className="mx-auto w-full max-w-[660px] pt-2">
          <div className="flex items-start gap-3">
            <div className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-brand-500 text-[12px] font-semibold text-white">
              {initials(email.senderName || 'O')}
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-baseline gap-1.5">
                <span className="text-[12.5px] font-semibold text-ink-900">
                  {email.senderName}
                </span>
                <span className="truncate text-[11px] text-ink-400">
                  &lt;{email.senderEmail}&gt;
                </span>
              </div>
              <div className="text-[11px] text-ink-400">
                to {email.toName ? `${email.toName} ` : ''}&lt;{email.toEmail}&gt;
              </div>
            </div>
            <div className="shrink-0 text-right text-[10.5px] text-ink-400">
              {formatDateTime(email.sentAt ?? email.scheduledAt)}
              <div className="mt-0.5 inline-flex items-center gap-1">
                <Clock className="h-2.5 w-2.5" />
                {statusLabel(email.status)}
              </div>
            </div>
          </div>

          <div
            className="prose-email mt-6 text-[13px] leading-relaxed text-ink-900 [&_a]:text-brand-700 [&_a]:underline [&_blockquote]:border-l-2 [&_blockquote]:border-[#D6D9DE] [&_blockquote]:pl-3 [&_img]:my-2 [&_img]:max-w-full [&_li]:ml-5 [&_ol]:list-decimal [&_ul]:list-disc"
            dangerouslySetInnerHTML={{ __html: email.body }}
          />

          {email.error && (
            <div className="mt-6 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-[11.5px] text-amber-800">
              {email.error}
            </div>
          )}

          <div className="mt-8 flex flex-wrap items-center gap-3 border-t border-[#F0F1F3] pt-3 text-[10.5px] text-ink-400">
            <span>batch {email.batchId.slice(0, 8)}</span>
            <span>· {email.batch.totalLeads} leads</span>
            <span>· delay {email.batch.delayMs}ms</span>
            <span>· limit {email.batch.hourlyLimit}/h</span>
            {email.previewUrl && (
              <a
                href={email.previewUrl}
                target="_blank"
                rel="noreferrer"
                className="ml-auto inline-flex items-center gap-1 text-brand-700 hover:underline"
              >
                Open in Ethereal <ExternalLink className="h-3 w-3" />
              </a>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
