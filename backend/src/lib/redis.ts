import Redis from 'ioredis';
import { redisConnection } from '../config/env.js';
import { createLogger } from './logger.js';

const log = createLogger('redis');

/**
 * General-purpose Redis client used for rate limiting, candidate locks and
 * Slack notification de-duplication.
 *
 * maxRetriesPerRequest must stay null for BullMQ compatibility when a
 * connection is shared with a Queue/Worker.
 */
export const redis = new Redis({
  ...redisConnection,
  maxRetriesPerRequest: null,
  enableReadyCheck: false,
  lazyConnect: false,
  retryStrategy: (times) => Math.min(times * 200, 3000),
});

redis.on('error', (err) => log.error('redis error', err.message));
redis.on('ready', () => log.info('connected'));

/** Create a fresh connection (BullMQ requires its own per-blocking-client). */
export const createRedisConnection = () =>
  new Redis({
    ...redisConnection,
    maxRetriesPerRequest: null,
    enableReadyCheck: false,
  });
