import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { api } from '../lib/api';
import { Button } from '../components/ui';

function GoogleMark() {
  return (
    <svg viewBox="0 0 48 48" className="h-3.5 w-3.5" aria-hidden>
      <path
        fill="#EA4335"
        d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
      />
      <path
        fill="#4285F4"
        d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
      />
      <path
        fill="#FBBC05"
        d="M10.53 28.59A14.5 14.5 0 0 1 9.77 24c0-1.6.27-3.14.76-4.59l-7.97-6.19A23.94 23.94 0 0 0 0 24c0 3.88.93 7.54 2.56 10.78l7.97-6.19z"
      />
      <path
        fill="#34A853"
        d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.46-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
      />
    </svg>
  );
}

export default function LoginPage() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [email, setEmail] = useState('oliver.brown@domain.io');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState<'google' | 'email' | null>(null);

  const { data: config } = useQuery({
    queryKey: ['auth-config'],
    queryFn: api.authConfig,
    staleTime: Infinity,
  });

  const googleLogin = () => {
    if (!config?.google) {
      toast.error('Google OAuth is not configured. Set GOOGLE_CLIENT_ID/SECRET in .env');
      return;
    }
    setLoading('google');
    window.location.href = '/api/auth/google';
  };

  const emailLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!config?.devLogin) {
      toast.error('Email sign-in is disabled — use "Login with Google".');
      return;
    }
    setLoading('email');
    try {
      await api.devLogin(email, 'Oliver Brown');
      await qc.invalidateQueries({ queryKey: ['me'] });
      navigate('/');
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setLoading(null);
    }
  };

  return (
    <div className="grid min-h-full place-items-center bg-[#FCFCFD] px-4">
      <div className="w-full max-w-[300px] rounded-lg border border-line bg-white px-6 py-7 shadow-card">
        <h1 className="mb-5 text-center text-[22px] font-bold tracking-tight">Login</h1>

        <button
          onClick={googleLogin}
          className="flex h-9 w-full items-center justify-center gap-2 rounded-md bg-brand-50 text-[12px] font-semibold text-ink-700 transition hover:bg-brand-100"
        >
          <GoogleMark />
          Login with Google
        </button>

        <div className="my-4 flex items-center gap-2">
          <span className="h-px flex-1 bg-[#F0F1F3]" />
          <span className="text-[10px] text-ink-400">or sign up through email</span>
          <span className="h-px flex-1 bg-[#F0F1F3]" />
        </div>

        <form onSubmit={emailLogin} className="space-y-2.5">
          <input
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="Email ID"
            type="email"
            autoComplete="email"
            className="h-9 w-full rounded-md bg-[#F5F6F7] px-3 text-[12px] text-ink-900 outline-none placeholder:text-ink-400 focus:ring-2 focus:ring-brand-200"
          />
          <input
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Password"
            type="password"
            autoComplete="current-password"
            className="h-9 w-full rounded-md bg-[#F5F6F7] px-3 text-[12px] text-ink-900 outline-none placeholder:text-ink-400 focus:ring-2 focus:ring-brand-200"
          />
          <Button
            type="submit"
            loading={loading === 'email'}
            className="mt-1 h-9 w-full rounded-md text-[12px] font-semibold"
          >
            Login
          </Button>
        </form>

        {config?.devLogin && (
          <p className="mt-3 text-center text-[10px] leading-relaxed text-ink-400">
            Dev mode: email login signs you in as{' '}
            <span className="font-medium text-ink-500">oliver.brown@domain.io</span>
          </p>
        )}
      </div>
    </div>
  );
}
