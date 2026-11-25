import { redis } from '../lib/redis.js';
import { env } from '../config/env.js';
import { createLogger } from '../lib/logger.js';

const log = createLogger('rate-limit');

const HOUR_MS = 3_600_000;

/**
 * Atomic fixed-window counter.
 *
 *   KEYS[1] -> rl:<scope>:<bucket>
 *   ARGV[1] -> limit
 *   ARGV[2] -> key ttl in seconds
 *
 * Returns { allowed (1|0), used, ttl }
 *
 * Atomicity matters: 5 workers can hit this simultaneously and the counter
 * still never overshoots. The counter lives in Redis, not process memory, so
 * it is correct across multiple worker processes / machines.
 */
const CONSUME_LUA = `
local key   = KEYS[1]
local limit = tonumber(ARGV[1])
local ttl   = tonumber(ARGV[2])

local used = tonumber(redis.call('GET', key) or '0')

if used >= limit then
  return {0, used, redis.call('TTL', key)}
end

used = redis.call('INCR', key)
if used == 1 then
  redis.call('EXPIRE', key, ttl)
end

return {1, used, redis.call('TTL', key)}
`;

export interface QuotaResult {
  allowed: boolean;
  used: number;
  limit: number;
  /** Hour window id, e.g. 493827 */
  bucket: number;
  /** ms until the next window opens (only meaningful when !allowed) */
  retryAfterMs: number;
  scopeKey: string;
}

export function hourBucket(now: number): number {
  return Math.floor(now / HOUR_MS);
}

export function nextWindowStart(now: number): number {
  return (hourBucket(now) + 1) * HOUR_MS;
}

/**
 * Try to reserve one send slot for the current hour window.
 * `limit` comes from the sender row when present, otherwise from
 * MAX_EMAILS_PER_HOUR. RATE_LIMIT_SCOPE=global switches to a single shared cap.
 */
export async function consumeSendQuota(params: {
  senderId: string;
  senderHourlyLimit?: number | null;
  now?: number;
}): Promise<QuotaResult> {
  const now = params.now ?? Date.now();
  const bucket = hourBucket(now);
  // The env value is the hard ceiling; a sender/batch override can only lower it.
  const limit =
    env.RATE_LIMIT_SCOPE === 'global'
      ? env.MAX_EMAILS_PER_HOUR
      : Math.min(params.senderHourlyLimit ?? env.MAX_EMAILS_PER_HOUR, env.MAX_EMAILS_PER_HOUR);

  const scopeKey =
    env.RATE_LIMIT_SCOPE === 'global'
      ? `rl:global:${bucket}`
      : `rl:sender:${params.senderId}:${bucket}`;

  const ttlSeconds = Math.max(Math.ceil((nextWindowStart(now) - now) / 1000) + 60, 120);

  try {
    const res = (await redis.eval(CONSUME_LUA, 1, scopeKey, String(limit), String(ttlSeconds))) as [
      number,
      number,
      number,
    ];
    const [allowed, used] = res;
    return {
      allowed: allowed === 1,
      used,
      limit,
      bucket,
      retryAfterMs: nextWindowStart(now) - now,
      scopeKey,
    };
  } catch (err) {
    // Fail-open is safer than stalling every email if Redis hiccups, but we
    // log loudly because it does bypass throttling for that send.
    log.error('quota check failed — allowing send', (err as Error).message);
    return {
      allowed: true,
      used: 0,
      limit,
      bucket,
      retryAfterMs: 0,
      scopeKey,
    };
  }
}

/** Release a reserved slot (used when a send fails before reaching SMTP). */
export async function releaseQuota(scopeKey: string): Promise<void> {
  try {
    await redis.decr(scopeKey);
  } catch {
    /* best effort */
  }
}

export async function getQuotaSnapshot(senderId: string, senderHourlyLimit?: number | null) {
  const now = Date.now();
  const bucket = hourBucket(now);
  const limit =
    env.RATE_LIMIT_SCOPE === 'global'
      ? env.MAX_EMAILS_PER_HOUR
      : (senderHourlyLimit ?? env.MAX_EMAILS_PER_HOUR);
  const scopeKey =
    env.RATE_LIMIT_SCOPE === 'global'
      ? `rl:global:${bucket}`
      : `rl:sender:${senderId}:${bucket}`;

  const used = Number((await redis.get(scopeKey)) ?? 0);
  return {
    used,
    limit,
    remaining: Math.max(limit - used, 0),
    resetsAt: new Date(nextWindowStart(now)).toISOString(),
    scope: env.RATE_LIMIT_SCOPE,
  };
}
