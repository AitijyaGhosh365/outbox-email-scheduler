import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, NavLink, useNavigate } from 'react-router-dom';
import { useState } from 'react';
import {
  ChevronDown,
  Clock,
  ExternalLink,
  LogOut,
  Menu,
  Send,
  Slack,
  Unplug,
  X,
  Zap,
} from 'lucide-react';
import { api } from '../lib/api';
import type { MeResponse } from '../lib/types';
import { cn } from '../lib/utils';
import { Avatar, Button } from './ui';
import { SendersModal } from './SendersModal';
import { toast } from 'sonner';

export function useMe() {
  return useQuery<MeResponse>({
    queryKey: ['me'],
    queryFn: api.me,
    staleTime: 15_000,
    retry: false,
  });
}

export function Sidebar() {
  const { data } = useMe();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [slackOpen, setSlackOpen] = useState(false);
  const [sendersOpen, setSendersOpen] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const user = data?.user;
  const counts = data?.counts;
  const slack = data?.slack;

  const logout = async () => {
    await api.logout();
    qc.clear();
    navigate('/login');
  };

  const toggleSlack = async () => {
    if (!slack?.connected) {
      if (!slack?.configured) {
        toast.error('Slack OAuth is not configured on the server (SLACK_CLIENT_ID / SECRET).');
        return;
      }
      window.location.href = api.slackConnectUrl();
      return;
    }
    setSlackOpen((v) => !v);
  };

  const testSlack = async () => {
    setBusy(true);
    try {
      await api.testSlack();
      toast.success('Test message sent to Slack');
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const disconnectSlack = async () => {
    setBusy(true);
    try {
      await api.disconnectSlack();
      await qc.invalidateQueries({ queryKey: ['me'] });
      toast.success('Slack disconnected');
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
      setSlackOpen(false);
    }
  };

  return (
    <>
      {/* Mobile menu trigger (sidebar becomes a drawer below lg) */}
      <button
        onClick={() => setDrawerOpen(true)}
        aria-label="Open menu"
        className="fixed left-3 top-3 z-50 grid h-9 w-9 place-items-center rounded-lg border border-line bg-white shadow-card lg:hidden"
      >
        <Menu className="h-4 w-4 text-ink-700" />
      </button>

      {drawerOpen && (
        <div
          className="fixed inset-0 z-30 bg-black/25 lg:hidden"
          onClick={() => setDrawerOpen(false)}
        />
      )}

      <aside
        className={cn(
          'fixed inset-y-0 left-0 z-40 flex h-full w-[212px] shrink-0 flex-col border-r border-line bg-white transition-transform duration-200 lg:static lg:translate-x-0',
          drawerOpen ? 'translate-x-0' : '-translate-x-full',
        )}
      >
        <div className="flex items-center justify-between px-3 pb-1 pt-[10px]">
          <Link
            to="/"
            onClick={() => setDrawerOpen(false)}
            className="text-[22px] font-extrabold leading-none tracking-[-0.07em]"
          >
            ONE
          </Link>
          <button
            onClick={() => setDrawerOpen(false)}
            aria-label="Close menu"
            className="icon-btn lg:hidden"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

      {/* user chip */}
      <div className="mx-1.5 mt-1 flex items-center gap-2 rounded-lg px-1.5 py-1.5 hover:bg-[#FAFAFA]">
        <Avatar src={user?.avatarUrl} name={user?.name ?? 'U'} size={30} />
        <div className="min-w-0 flex-1">
          <div className="truncate text-[11px] font-semibold leading-tight text-ink-900">
            {user?.name ?? '—'}
          </div>
          <div className="truncate text-[10px] leading-tight text-ink-400">
            {user?.email ?? ''}
          </div>
        </div>
        <ChevronDown className="h-3 w-3 shrink-0 text-ink-400" />
      </div>

      {/* compose */}
      <div className="px-1.5 py-3">
        <Link
          to="/compose"
          className="grid h-9 w-full place-items-center rounded-full border border-brand-600 text-[12.5px] font-medium text-brand-700 transition hover:bg-brand-50"
        >
          Compose
        </Link>
      </div>

      <div className="px-3 pb-1 text-[9px] font-semibold uppercase tracking-[0.13em] text-ink-400">
        Core
      </div>

      <nav className="px-1.5">
        <NavItem
          to="/"
          icon={<Clock className="h-3.5 w-3.5" />}
          label="Scheduled"
          count={counts?.scheduled ?? 0}
        />
        <NavItem
          to="/sent"
          icon={<Send className="h-3.5 w-3.5" />}
          label="Sent"
          count={counts?.sent ?? 0}
        />
      </nav>

      <div className="mt-auto border-t border-line px-1.5 py-2">
        <div className="relative">
          <button
            onClick={toggleSlack}
            className={cn(
              'flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-[11.5px] transition hover:bg-[#F7F8F9]',
              slack?.connected ? 'text-ink-700' : 'text-ink-500',
            )}
          >
            <Slack className="h-3.5 w-3.5" />
            <span className="truncate">
              {slack?.connected ? `Slack · ${slack.teamName ?? 'connected'}` : 'Connect Slack'}
            </span>
            {slack?.connected && (
              <span className="ml-auto h-1.5 w-1.5 shrink-0 rounded-full bg-brand-500" />
            )}
          </button>

          {slackOpen && slack?.connected && (
            <div className="absolute bottom-full left-0 mb-1 w-[190px] rounded-lg border border-line bg-white p-1 shadow-pop">
              <button
                onClick={testSlack}
                disabled={busy}
                className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-[11.5px] hover:bg-[#F7F8F9]"
              >
                <Zap className="h-3 w-3" /> Send test message
              </button>
              <button
                onClick={disconnectSlack}
                disabled={busy}
                className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-[11.5px] text-red-600 hover:bg-red-50"
              >
                <Unplug className="h-3 w-3" /> Disconnect
              </button>
            </div>
          )}
        </div>

        <a
          href="/admin/queues"
          target="_blank"
          rel="noreferrer"
          className="flex items-center gap-2 rounded-md px-2 py-1.5 text-[11.5px] text-ink-500 transition hover:bg-[#F7F8F9]"
        >
          <ExternalLink className="h-3.5 w-3.5" />
          Queue dashboard
        </a>

        <button
          onClick={() => setSendersOpen(true)}
          className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-[11.5px] text-ink-500 transition hover:bg-[#F7F8F9]"
        >
          <Send className="h-3.5 w-3.5" />
          Manage senders
        </button>

        <Button
          variant="ghost"
          size="sm"
          className="w-full justify-start px-2 text-[11.5px] font-normal"
          onClick={logout}
        >
          <LogOut className="h-3.5 w-3.5" /> Logout
        </Button>
      </div>
      </aside>

      <SendersModal open={sendersOpen} onClose={() => setSendersOpen(false)} />
    </>
  );
}

function NavItem({
  to,
  icon,
  label,
  count,
}: {
  to: string;
  icon: React.ReactNode;
  label: string;
  count: number;
}) {
  return (
    <NavLink
      to={to}
      end
      className={({ isActive }) =>
        cn(
          'mb-0.5 flex h-9 items-center gap-2 rounded-md px-2 text-[12.5px] transition',
          isActive
            ? 'bg-brand-100 font-medium text-brand-700'
            : 'text-ink-700 hover:bg-[#F7F8F9]',
        )
      }
    >
      {({ isActive }) => (
        <>
          <span className={isActive ? 'text-brand-700' : 'text-ink-400'}>{icon}</span>
          <span>{label}</span>
          <span
            className={cn(
              'ml-auto text-[11px] tabular-nums',
              isActive ? 'text-brand-700' : 'text-ink-400',
            )}
          >
            {count}
          </span>
        </>
      )}
    </NavLink>
  );
}
