export type EmailStatus = 'SCHEDULED' | 'SENDING' | 'SENT' | 'FAILED' | 'CANCELLED';

export interface User {
  id: string;
  email: string;
  name: string;
  avatarUrl?: string | null;
}

export interface Sender {
  id: string;
  email: string;
  name: string;
  isDefault: boolean;
  hourlyLimit: number | null;
}

export interface Counts {
  scheduled: number;
  sent: number;
  failed: number;
}

export interface SlackStatus {
  connected: boolean;
  configured: boolean;
  teamName: string | null;
  channel: string | null;
  connectedAt: string | null;
}

export interface Quota {
  used: number;
  limit: number;
  remaining: number;
  resetsAt: string;
  scope: 'sender' | 'global';
}

export interface AppDefaults {
  delayMs: number;
  hourlyLimit: number;
  rateLimitScope: 'sender' | 'global';
  maxLeadsPerBatch: number;
}

export interface MeResponse {
  user: User;
  senders: Sender[];
  counts: Counts;
  slack: SlackStatus;
  quota: Quota | null;
  defaults: AppDefaults;
}

export interface EmailItem {
  id: string;
  batchId: string;
  toEmail: string;
  toName: string | null;
  subject: string;
  preview: string;
  status: EmailStatus;
  starred: boolean;
  scheduledAt: string;
  sentAt: string | null;
  senderEmail: string;
  senderName: string;
  messageId: string | null;
  previewUrl: string | null;
  error: string | null;
  attempts: number;
}

export interface EmailListResponse {
  items: EmailItem[];
  total: number;
  page: number;
  pageSize: number;
  source: string;
}

export interface EmailDetail extends EmailItem {
  body: string;
  batch: {
    id: string;
    totalLeads: number;
    subject: string;
    startAt: string;
    delayMs: number;
    hourlyLimit: number;
  };
}

export interface Recipient {
  email: string;
  name?: string | null;
}

export interface CreateBatchPayload {
  subject: string;
  html: string;
  startAt: string;
  delayMs: number;
  hourlyLimit: number;
  senderId?: string;
  recipients: Recipient[];
}

export interface CreatedBatch {
  id: string;
  subject: string;
  totalLeads: number;
  scheduledCount: number;
  startAt: string;
  delayMs: number;
  hourlyLimit: number;
  status: string;
}

export interface AuthConfig {
  google: boolean;
  devLogin: boolean;
  slack: boolean;
}

export interface QueueStats {
  counts: {
    waiting: number;
    active: number;
    delayed: number;
    completed: number;
    failed: number;
    paused: number;
  };
  config: {
    concurrency: number;
    minDelayMs: number;
    hourlyLimit: number;
    scope: 'sender' | 'global';
  };
}
