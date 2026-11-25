import type {
  AuthConfig,
  CreatedBatch,
  CreateBatchPayload,
  EmailDetail,
  EmailListResponse,
  MeResponse,
  QueueStats,
  Sender,
  SlackStatus,
} from './types';

const BASE = (import.meta.env.VITE_API_URL as string | undefined) ?? '';

export class ApiError extends Error {
  status: number;
  code?: string;
  details?: unknown;

  constructor(status: number, message: string, code?: string, details?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    credentials: 'include',
    headers: {
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      ...(init.headers ?? {}),
    },
  });

  if (res.status === 204) return undefined as T;

  const text = await res.text();
  let body: any = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }

  if (!res.ok) {
    const message =
      body?.error?.message ?? (typeof body === 'string' && body ? body : `Request failed (${res.status})`);
    throw new ApiError(res.status, message, body?.error?.code, body?.error?.details);
  }

  return body as T;
}

export const api = {
  authConfig: () => request<AuthConfig>('/api/auth/config'),
  me: () => request<MeResponse>('/api/auth/me'),
  devLogin: (email?: string, name?: string) =>
    request<{ ok: boolean }>('/api/auth/dev-login', {
      method: 'POST',
      body: JSON.stringify({ email, name }),
    }),
  logout: () => request<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }),

  listEmails: (params: {
    tab: 'scheduled' | 'sent';
    q?: string;
    page?: number;
    pageSize?: number;
    senderId?: string;
  }) => {
    const search = new URLSearchParams();
    search.set('tab', params.tab);
    if (params.q) search.set('q', params.q);
    if (params.page) search.set('page', String(params.page));
    if (params.pageSize) search.set('pageSize', String(params.pageSize));
    if (params.senderId) search.set('senderId', params.senderId);
    return request<EmailListResponse>(`/api/emails?${search.toString()}`);
  },

  getEmail: (id: string) => request<EmailDetail>(`/api/emails/${id}`),
  cancelEmail: (id: string) =>
    request<{ ok: boolean; status: string }>(`/api/emails/${id}/cancel`, { method: 'POST' }),
  retryEmail: (id: string) =>
    request<{ ok: boolean; status: string }>(`/api/emails/${id}/retry`, { method: 'POST' }),
  deleteEmail: (id: string) =>
    request<{ ok: boolean }>(`/api/emails/${id}`, { method: 'DELETE' }),
  toggleStar: (id: string, starred: boolean) =>
    request<{ ok: boolean; starred: boolean }>(`/api/emails/${id}/star`, {
      method: 'PATCH',
      body: JSON.stringify({ starred }),
    }),

  createBatch: (payload: CreateBatchPayload) =>
    request<CreatedBatch>('/api/batches', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  senders: () => request<{ items: Sender[] }>('/api/senders'),
  createSender: (payload: { email: string; name: string; hourlyLimit?: number }) =>
    request<Sender>('/api/senders', { method: 'POST', body: JSON.stringify(payload) }),
  updateSender: (id: string, payload: { name?: string; hourlyLimit?: number | null; isDefault?: boolean }) =>
    request<Sender>(`/api/senders/${id}`, { method: 'PATCH', body: JSON.stringify(payload) }),
  deleteSender: (id: string) =>
    request<{ ok: boolean }>(`/api/senders/${id}`, { method: 'DELETE' }),

  slackStatus: () => request<SlackStatus>('/api/slack/status'),
  disconnectSlack: () =>
    request<{ ok: boolean }>('/api/slack/disconnect', { method: 'POST' }),
  testSlack: () => request<{ ok: boolean }>('/api/slack/test', { method: 'POST' }),
  slackConnectUrl: () => `${BASE}/api/slack/connect`,

  queueStats: () => request<QueueStats>('/api/queue/stats'),
};
