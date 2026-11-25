import { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { MailCheck, Send } from 'lucide-react';
import { api } from '../lib/api';
import { EmailRow } from '../components/EmailRow';
import { SearchHeader } from '../components/SearchHeader';
import { Button, EmptyState, ListSkeleton } from '../components/ui';
import { useMe } from '../components/Sidebar';

const PAGE_SIZE = 50;

export default function EmailsPage({ tab }: { tab: 'scheduled' | 'sent' }) {
  const [search, setSearch] = useState('');
  const [debounced, setDebounced] = useState('');
  const [page, setPage] = useState(1);
  const [senderId, setSenderId] = useState<string | null>(null);
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { data: me } = useMe();

  useEffect(() => {
    const t = setTimeout(() => {
      setDebounced(search.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(t);
  }, [search]);

  const { data, isLoading, isFetching, refetch, isError, error } = useQuery({
    queryKey: ['emails', tab, debounced, page, senderId],
    queryFn: () => api.listEmails({ tab, q: debounced, page, pageSize: PAGE_SIZE, senderId: senderId ?? undefined }),
    placeholderData: (prev) => prev,
  });

  // Cheap polling so a scheduled email flipping to SENT appears without a reload.
  useEffect(() => {
    const id = setInterval(() => {
      void qc.invalidateQueries({ queryKey: ['emails', tab] });
      void qc.invalidateQueries({ queryKey: ['me'] });
    }, 15_000);
    return () => clearInterval(id);
  }, [qc, tab]);

  const total = data?.total ?? 0;
  const items = data?.items ?? [];
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const empty = !isLoading && items.length === 0;

  const emptyCopy = useMemo(
    () =>
      debounced
        ? {
            title: 'No matches',
            description: `Nothing matched “${debounced}” in your ${
              tab === 'sent' ? 'sent' : 'scheduled'
            } emails.`,
          }
        : tab === 'sent'
          ? {
              title: 'Nothing sent yet',
              description:
                'Emails show up here as soon as the worker delivers them through Ethereal SMTP.',
            }
          : {
              title: 'No scheduled emails',
              description:
                'Compose a campaign and it will appear here with its scheduled send time.',
            },
    [debounced, tab],
  );

  return (
    <div className="flex h-full min-w-0 flex-1 flex-col">
      <SearchHeader
        value={search}
        onChange={setSearch}
        onRefresh={() => {
          void refetch();
          void qc.invalidateQueries({ queryKey: ['me'] });
        }}
        refreshing={isFetching}
        placeholder={tab === 'sent' ? 'Search sent emails' : 'Search scheduled emails'}
        senders={me?.senders}
        senderId={senderId}
        onSenderChange={(id) => {
          setSenderId(id);
          setPage(1);
        }}
      />

      {isError && (
        <div className="px-5 py-3 text-[12px] text-red-600">
          Could not load emails: {(error as Error).message}
        </div>
      )}

      <div className="min-h-0 flex-1 overflow-y-auto">
        {isLoading && <ListSkeleton rows={8} />}

        {empty && (
          <EmptyState
            icon={tab === 'sent' ? <MailCheck className="h-6 w-6" /> : <Send className="h-6 w-6" />}
            title={emptyCopy.title}
            description={emptyCopy.description}
            action={
              !debounced && tab === 'scheduled' ? (
                <Button onClick={() => navigate('/compose')} size="sm">
                  Compose new email
                </Button>
              ) : undefined
            }
          />
        )}

        {!isLoading &&
          items.map((email) => <EmailRow key={email.id} email={email} />)}
      </div>

      {(pageCount > 1 || total > 0) && !isLoading && (
        <div className="flex h-10 shrink-0 flex-wrap items-center justify-between gap-1 border-t border-[#F3F4F6] px-3 text-[11px] text-ink-400 sm:px-5">
          <span>
            {total === 0
              ? 'No results'
              : `Showing ${(page - 1) * PAGE_SIZE + 1}–${Math.min(
                  page * PAGE_SIZE,
                  total,
                )} of ${total}`}
            {data?.source === 'elasticsearch' && (
              <span className="ml-2 rounded bg-brand-50 px-1.5 py-0.5 text-[10px] text-brand-700">
                elasticsearch
              </span>
            )}
          </span>
          {pageCount > 1 && (
            <span className="flex items-center gap-1">
              <button
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="rounded px-2 py-1 hover:bg-[#F3F4F6] disabled:opacity-40"
              >
                Prev
              </button>
              <span className="tabular-nums">
                {page} / {pageCount}
              </span>
              <button
                disabled={page >= pageCount}
                onClick={() => setPage((p) => Math.min(pageCount, p + 1))}
                className="rounded px-2 py-1 hover:bg-[#F3F4F6] disabled:opacity-40"
              >
                Next
              </button>
            </span>
          )}
        </div>
      )}

      {me?.quota && tab === 'scheduled' && me.quota.remaining < me.quota.limit * 0.1 && (
        <div className="border-t border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-800 sm:px-5">
          Hourly send limit nearly reached ({me.quota.used}/{me.quota.limit}). Remaining emails
          will roll into the next hour window automatically.
        </div>
      )}
    </div>
  );
}
