import { EmailStatus, Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { prisma } from '../lib/prisma.js';
import { env } from '../config/env.js';
import { badRequest, notFound } from '../lib/httpError.js';
import { createLogger } from '../lib/logger.js';
import { emailQueue, jobIdFor, type EmailJobData } from '../queue/emailQueue.js';
import { indexEmail } from '../lib/elastic.js';

const log = createLogger('scheduler');

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export interface RecipientInput {
  email: string;
  name?: string | null;
}

export interface CreateBatchInput {
  subject: string;
  html: string;
  startAt: Date;
  delayMs: number;
  hourlyLimit: number;
  recipients: RecipientInput[];
  senderId?: string;
}

export function normalizeRecipients(input: RecipientInput[]): RecipientInput[] {
  const seen = new Set<string>();
  const out: RecipientInput[] = [];
  for (const r of input) {
    const email = (r.email || '').trim().toLowerCase();
    if (!EMAIL_RE.test(email)) continue;
    if (seen.has(email)) continue;
    seen.add(email);
    out.push({ email, name: r.name?.trim() || null });
  }
  return out;
}

async function resolveSender(userId: string, senderId?: string) {
  if (senderId) {
    const sender = await prisma.sender.findFirst({ where: { id: senderId, userId } });
    if (!sender) throw notFound('Sender not found');
    return sender;
  }
  const sender =
    (await prisma.sender.findFirst({ where: { userId, isDefault: true } })) ??
    (await prisma.sender.findFirst({ where: { userId }, orderBy: { createdAt: 'asc' } }));
  if (!sender) {
    throw badRequest('No sender configured. Add a sender address first.');
  }
  return sender;
}

/**
 * Creates the batch + one DB row per lead, then registers every lead as a
 * BullMQ **delayed job**. Nothing is scheduled by polling or cron: the delay
 * lives in Redis (BullMQ delayed set) and survives restarts.
 */
export async function createBatchAndSchedule(userId: string, input: CreateBatchInput) {
  const recipients = normalizeRecipients(input.recipients);
  if (!recipients.length) throw badRequest('No valid recipient email addresses found');
  if (recipients.length > env.MAX_LEADS_PER_BATCH) {
    throw badRequest(`Too many leads (${recipients.length}). Max ${env.MAX_LEADS_PER_BATCH}.`);
  }

  const sender = await resolveSender(userId, input.senderId);
  const startAt = input.startAt;
  const delayMs = Math.max(0, input.delayMs);

  const rows: Prisma.ScheduledEmailCreateManyInput[] = [];
  const batchId = randomUUID();

  recipients.forEach((r, i) => {
    rows.push({
      id: randomUUID(),
      batchId,
      userId,
      senderId: sender.id,
      toEmail: r.email,
      toName: r.name ?? null,
      subject: input.subject,
      body: input.html,
      scheduledAt: new Date(startAt.getTime() + i * delayMs),
      status: EmailStatus.SCHEDULED,
      ordinal: i,
      idempotencyKey: `${batchId}:${r.email}`,
    });
  });

  const result = await prisma.$transaction(async (tx) => {
    const batch = await tx.emailBatch.create({
      data: {
        id: batchId,
        userId,
        senderId: sender.id,
        subject: input.subject,
        body: input.html,
        startAt,
        delayMs,
        hourlyLimit: input.hourlyLimit,
        totalLeads: recipients.length,
        status: 'PENDING',
      },
    });
    await tx.scheduledEmail.createMany({ data: rows });
    return batch;
  });

  const created = await prisma.scheduledEmail.findMany({
    where: { batchId: result.id },
    orderBy: { scheduledAt: 'asc' },
    select: { id: true, scheduledAt: true, ordinal: true, toEmail: true, toName: true, subject: true, body: true, status: true, senderId: true, createdAt: true, sentAt: true },
  });

  await enqueueEmails(
    created.map((e, i) => ({
      emailId: e.id,
      batchId: result.id,
      userId,
      senderId: sender.id,
      ordinal: e.ordinal ?? i,
      scheduledAt: e.scheduledAt,
    })),
  );

  await prisma.emailBatch.update({
    where: { id: result.id },
    data: { status: 'SCHEDULED' },
  });

  // Best-effort search indexing (never blocks the API response).
  void bulkIndex(created, userId, result.id, sender.email);

  log.info(`scheduled batch ${result.id}: ${created.length} emails from ${sender.email}`);
  return {
    batch: { ...result, totalLeads: created.length, status: 'SCHEDULED' as const },
    scheduledCount: created.length,
  };
}

export async function enqueueEmails(
  emails: Array<{
    emailId: string;
    batchId: string;
    userId: string;
    senderId: string;
    ordinal: number;
    scheduledAt: Date;
  }>,
) {
  const now = Date.now();
  const jobs: Array<{ name: string; data: EmailJobData; opts: Record<string, unknown> }> =
    emails.map((e) => ({
      name: 'send-email',
      data: {
        emailId: e.emailId,
        batchId: e.batchId,
        userId: e.userId,
        senderId: e.senderId,
        ordinal: e.ordinal,
      },
      opts: {
        jobId: jobIdFor(e.emailId),
        delay: Math.max(0, e.scheduledAt.getTime() - now),
      },
    }));

  const CHUNK = 200;
  for (let i = 0; i < jobs.length; i += CHUNK) {
    await emailQueue.addBulk(jobs.slice(i, i + CHUNK));
  }

  return jobs.length;
}

async function bulkIndex(
  emails: Array<any>,
  userId: string,
  batchId: string,
  senderEmail: string,
) {
  for (const e of emails) {
    void indexEmail({
      emailId: e.id,
      userId,
      batchId,
      senderId: e.senderId,
      senderEmail,
      toEmail: e.toEmail,
      toName: e.toName,
      subject: e.subject,
      body: e.body,
      status: e.status,
      scheduledAt: e.scheduledAt.toISOString(),
      sentAt: e.sentAt ? e.sentAt.toISOString() : null,
      createdAt: e.createdAt.toISOString(),
    });
  }
}

/**
 * Restart repair. BullMQ keeps delayed jobs in Redis, so normally there is
 * nothing to do — this only re-adds rows whose Redis job disappeared (flushed
 * Redis, deleted job, or an API crash between DB commit and enqueue).
 *
 * It is NOT a scheduler: it never decides *when* an email is sent, it only
 * re-attaches a missing delayed job at its already-stored scheduledAt.
 */
export async function recoverOrphanedJobs(): Promise<{ checked: number; readded: number }> {
  const now = Date.now();
  const horizon = new Date(now + 30 * 60_000);

  const candidates = await prisma.scheduledEmail.findMany({
    where: { status: EmailStatus.SCHEDULED, scheduledAt: { lte: horizon } },
    orderBy: { scheduledAt: 'asc' },
    take: 500,
    select: {
      id: true,
      batchId: true,
      userId: true,
      senderId: true,
      ordinal: true,
      scheduledAt: true,
    },
  });

  let readded = 0;
  const missing: typeof candidates = [];

  for (const c of candidates) {
    const existing = await emailQueue.getJob(jobIdFor(c.id));
    if (!existing) missing.push(c);
  }

  if (missing.length) {
    await enqueueEmails(
      missing.map((m) => ({
        emailId: m.id,
        batchId: m.batchId,
        userId: m.userId,
        senderId: m.senderId,
        ordinal: m.ordinal,
        scheduledAt: m.scheduledAt,
      })),
    );
    readded = missing.length;
    log.warn(`recovered ${readded} orphaned delayed job(s) after restart`);
  }

  // Jobs whose worker died mid-send stay in SENDING forever. Release them
  // after a safety window so the queue can retry them.
  const stale = await prisma.scheduledEmail.updateMany({
    where: {
      status: EmailStatus.SENDING,
      updatedAt: { lt: new Date(now - 10 * 60_000) },
    },
    data: { status: EmailStatus.SCHEDULED },
  });
  if (stale.count) log.warn(`released ${stale.count} stale SENDING row(s) back to SCHEDULED`);

  return { checked: candidates.length, readded };
}
