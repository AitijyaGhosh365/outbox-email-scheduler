import { Navigate, Outlet, Route, Routes, useLocation } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api } from './lib/api';
import { useMe, Sidebar } from './components/Sidebar';
import { Spinner } from './components/ui';
import LoginPage from './pages/LoginPage';
import EmailsPage from './pages/EmailsPage';
import ComposePage from './pages/ComposePage';
import EmailDetailPage from './pages/EmailDetailPage';
import { useEffect } from 'react';
import { toast } from 'sonner';

function FullPageLoader() {
  return (
    <div className="grid h-full place-items-center">
      <Spinner className="h-5 w-5" />
    </div>
  );
}

/** Routes that keep the sidebar (Scheduled / Sent). */
function Shell() {
  const { data, isLoading, isError } = useMe();
  const location = useLocation();

  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const slack = params.get('slack');
    if (!slack) return;
    if (slack === 'connected') toast.success('Slack connected');
    if (slack === 'denied') toast.error('Slack authorization was denied');
    if (slack === 'error') toast.error('Slack connection failed');
  }, [location.search]);

  if (isLoading) return <FullPageLoader />;
  if (isError || !data) return <Navigate to="/login" replace />;

  return (
    <div className="flex h-full overflow-hidden">
      <Sidebar />
      <Outlet />
    </div>
  );
}

/** Full-width routes (compose, email detail) that still require auth. */
function Authed() {
  const { data, isLoading, isError } = useMe();
  if (isLoading) return <FullPageLoader />;
  if (isError || !data) return <Navigate to="/login" replace />;
  return <Outlet />;
}

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route element={<Shell />}>
        <Route path="/" element={<EmailsPage tab="scheduled" />} />
        <Route path="/sent" element={<EmailsPage tab="sent" />} />
      </Route>
      <Route element={<Authed />}>
        <Route path="/compose" element={<ComposePage />} />
        <Route path="/emails/:id" element={<EmailDetailPage />} />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
