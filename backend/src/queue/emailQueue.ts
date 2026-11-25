import { Queue, QueueEvents } from 'bullmq';
import { env, redisConnection } from '../config/env.js';
import { createLogger } from '../lib/logger.js';

const log = createLogger('queue');

export const QUEUE_NAME = 'email-send';

export interface EmailJobData {
  emailId: string;
  batchId: string;
  userId: string;
  senderId: string;
  /** Position of this lead inside its batch — used to preserve send order when
   *  a job is pushed into a later rate-limit window. */
  ordinal: number;
}

/**
 * Job id is derived from the DB row id, so adding the same email twice is a
 * no-op inside BullMQ. Combined with the unique `idempotencyKey` in Postgres
 * this guarantees a single send per (batch, recipient).
 *
 * NB: BullMQ forbids ':' inside custom job ids.
 */
export const jobIdFor = (emailId: string) => `em_${emailId}`;

export const emailQueue = new Queue<EmailJobData>(QUEUE_NAME, {
  connection: redisConnection,
  defaultJobOptions: {
    attempts: 3,
    backoff: { type: 'exponential', delay: 5_000 },
    // Keep a bounded history for the dashboard, never auto-delete pending work.
    removeOnComplete: { age: 24 * 3600, count: 5_000 },
    removeOnFail: { age: 7 * 24 * 3600, count: 5_000 },
  },
});

/**
 * Queue-level limiter = "minimum delay between two sends".
 * Applies across every worker/instance attached to this queue, so the throttle
 * holds even with concurrency > 1 or multiple worker processes.
 */
export const queueLimiter = {
  max: 1,
  duration: Math.max(env.MIN_DELAY_BETWEEN_EMAILS_MS, 1),
};

export const queueEvents = new QueueEvents(QUEUE_NAME, {
  connection: redisConnection,
});

queueEvents.on('error', (err) => log.error('queue events error', err.message));

export const queueConnection = redisConnection;

log.info(
  `queue "${QUEUE_NAME}" ready (min ${queueLimiter.duration}ms between sends, concurrency ${env.WORKER_CONCURRENCY})`,
);
