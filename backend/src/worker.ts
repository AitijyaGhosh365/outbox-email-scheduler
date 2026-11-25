import { DelayedError, UnrecoverableError, Worker } from 'bullmq';
import { EmailStatus } from '@prisma/client';
import { env, redisConnection } from './config/env.js';
import { prisma } from './lib/prisma.js';
import { createLogger } from './lib/logger.js';
import { sendMail } from './lib/mailer.js';
import { stripHtml, indexEmail } from './lib/elastic.js';
import { QUEUE_NAME, queueLimiter, type EmailJobData } from './queue/emailQueue.js';
import {
  consumeSendQuota,
  nextWindowStart,
} from './services/rateLimit.js';
import { notifyRateLimitHit } from './services/slack.js';
import { recoverOrphanedJobs } from './services/scheduler.js';

const log = createLogger('worker');

export const worker = new Worker<EmailJobData>(
  QUEUE_NAME,
  async (job, token) => {
    const { emailId } = job.data;

    const email = await prisma.scheduledEmail.findUnique({
      where: { id: emailId },
      include: { sender: true, batch: { select: { hourlyLimit: true, subject: true } } },
    });

    if (!email) {
      log.warn(`job ${job.id}: email row missing, dropping`);
      return { skipped: 'missing' };
    }

    // Hard idempotency: if another attempt already finished this row, stop.
    if (email.status === EmailStatus.SENT) {
      log.debug(`job ${job.id}: already sent, no-op`);
      return { skipped: 'already-sent' };
    }
    if (email.status === EmailStatus.CANCELLED) {
      return { skipped: 'cancelled' };
    }

    // ── Rate limit (before claiming, so a blocked email keeps SCHEDULED) ──
    // The effective cap is the strictest of: the batch's own "Hourly Limit",
    // the sender override, and MAX_EMAILS_PER_HOUR from the environment.
    const quota = await consumeSendQuota({
      senderId: email.senderId,
      senderHourlyLimit: Math.min(
        email.batch.hourlyLimit,
        email.sender.hourlyLimit ?? Number.MAX_SAFE_INTEGER,
      ),
    });

    if (!quota.allowed) {
      const targetWindow = nextWindowStart(Date.now());

      // Keep relative order inside the batch: position i gets i * min-delay
      // slots into the next window, capped so nothing is pushed a full hour out.
      const slotOffset = Math.min(
        email.ordinal * env.MIN_DELAY_BETWEEN_EMAILS_MS,
        55 * 60_000,
      );
      const target = targetWindow + slotOffset;

      const deferred = await prisma.scheduledEmail.count({
        where: { senderId: email.senderId, status: EmailStatus.SCHEDULED },
      });

      log.warn(
        `hourly limit hit for ${email.sender.email} (${quota.used}/${quota.limit}) — ` +
          `delaying job ${job.id} to ${new Date(target).toISOString()}`,
      );

      try {
        await notifyRateLimitHit({
          userId: email.userId,
          senderId: email.senderId,
          senderEmail: email.sender.email,
          bucket: quota.bucket,
          limit: quota.limit,
          used: quota.used,
          resetsAt: new Date(targetWindow),
          queuedAfterWindow: deferred,
        });
      } catch (err) {
        // Never let a Slack hiccup block email delivery.
        log.warn('slack notify failed', (err as Error).message);
      }

      await prisma.scheduledEmail.update({
        where: { id: email.id },
        data: {
          scheduledAt: new Date(target),
          error: `Deferred to next hour window by rate limit (${quota.limit}/h)`,
        },
      });

      await job.moveToDelayed(target, token);
      // Tells BullMQ the job was rescheduled, not failed.
      throw new DelayedError();
    }

    // ── Atomic claim: only one worker can flip SCHEDULED → SENDING ──
    const claim = await prisma.scheduledEmail.updateMany({
      where: { id: email.id, status: EmailStatus.SCHEDULED },
      data: { status: EmailStatus.SENDING, attempts: { increment: 1 }, error: null },
    });

    if (claim.count === 0) {
      log.warn(`job ${job.id}: lost claim race / already handled — skipping`);
      return { skipped: 'claim-lost' };
    }

    try {
      const result = await sendMail({
        from: email.sender.email,
        fromName: email.sender.name,
        to: email.toEmail,
        subject: email.subject,
        html: email.body,
        text: stripHtml(email.body),
        headers: {
          // Stable Message-ID: helps receivers de-duplicate retries.
          'Message-ID': `<${email.idempotencyKey.replace(/[^a-zA-Z0-9@._-]/g, '.')}@outbox.local>`,
          'X-Outbox-Batch': email.batchId,
        },
      });

      const sentAt = new Date();
      await prisma.scheduledEmail.update({
        where: { id: email.id },
        data: {
          status: EmailStatus.SENT,
          sentAt,
          messageId: result.messageId,
          previewUrl: result.previewUrl,
          error: null,
        },
      });

      void indexEmail({
        emailId: email.id,
        userId: email.userId,
        batchId: email.batchId,
        senderId: email.senderId,
        senderEmail: email.sender.email,
        toEmail: email.toEmail,
        toName: email.toName,
        subject: email.subject,
        body: email.body,
        status: 'SENT',
        scheduledAt: email.scheduledAt.toISOString(),
        sentAt: sentAt.toISOString(),
        createdAt: email.createdAt.toISOString(),
      });

      log.info(`sent ${email.toEmail} via ${email.sender.email} (${result.messageId})`);
      await finalizeBatchIfDone(email.batchId);

      return { messageId: result.messageId, previewUrl: result.previewUrl };
    } catch (err) {
      const message = (err as Error).message ?? 'send failed';
      const attempts = job.attemptsMade + 1;
      const maxAttempts = job.opts.attempts ?? 1;

      const permanent =
        /invalid|not found|does not exist|550|551|553|recipient address rejected/i.test(
          message,
        );

      if (permanent || attempts >= maxAttempts) {
        await prisma.scheduledEmail.update({
          where: { id: email.id },
          data: { status: EmailStatus.FAILED, error: message.slice(0, 1000) },
        });
        log.error(`failed permanently ${email.toEmail}: ${message}`);
        await finalizeBatchIfDone(email.batchId);

        if (permanent) throw new UnrecoverableError(message);
        throw err;
      }

      // Allow the retry to re-claim the row.
      await prisma.scheduledEmail.update({
        where: { id: email.id },
        data: { status: EmailStatus.SCHEDULED, error: message.slice(0, 1000) },
      });
      log.warn(`retry ${attempts}/${maxAttempts} for ${email.toEmail}: ${message}`);
      throw err;
    }
  },
  {
    connection: redisConnection,
    concurrency: env.WORKER_CONCURRENCY,
    // Global throttle: max 1 job per MIN_DELAY_BETWEEN_EMAILS_MS.
    limiter: queueLimiter,
    // A stalled job is retried automatically — the SCHEDULED→SENDING claim
    // makes the retry a no-op if the original already finished.
    stalledInterval: 30_000,
    maxStalledCount: 2,
    lockDuration: 60_000,
  },
);

async function finalizeBatchIfDone(batchId: string) {
  const remaining = await prisma.scheduledEmail.count({
    where: {
      batchId,
      status: { in: [EmailStatus.SCHEDULED, EmailStatus.SENDING] },
    },
  });
  if (remaining > 0) return;

  const failed = await prisma.scheduledEmail.count({
    where: { batchId, status: EmailStatus.FAILED },
  });
  await prisma.emailBatch.update({
    where: { id: batchId },
    data: { status: failed > 0 ? 'PARTIAL' : 'COMPLETED' },
  });
}

worker.on('completed', (job) => log.debug(`job ${job.id} completed`));
worker.on('failed', (job, err) => log.warn(`job ${job?.id} failed: ${err.message}`));
worker.on('stalled', (jobId) => log.warn(`job ${jobId} stalled`));
worker.on('error', (err) => log.error('worker error', err.message));

worker.on('ready', () => {
  log.info(
    `worker ready — concurrency ${env.WORKER_CONCURRENCY}, ` +
      `min delay ${env.MIN_DELAY_BETWEEN_EMAILS_MS}ms, ` +
      `limit ${env.MAX_EMAILS_PER_HOUR}/h (${env.RATE_LIMIT_SCOPE})`,
  );
});

// On boot: re-attach any delayed job that went missing while we were down.
void recoverOrphanedJobs().catch((err) =>
  log.error('recovery sweep failed', (err as Error).message),
);

// Lightweight repair loop (NOT a cron scheduler — it never decides send times,
// it only re-attaches lost BullMQ delayed jobs).
const recovery = setInterval(() => {
  void recoverOrphanedJobs().catch((err) =>
    log.error('recovery sweep failed', (err as Error).message),
  );
}, 60_000);
recovery.unref?.();

async function shutdown(signal: string) {
  log.info(`${signal} received — closing worker gracefully`);
  clearInterval(recovery);
  await worker.close();
  await prisma.$disconnect();
  process.exit(0);
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
