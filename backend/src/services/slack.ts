import jwt from 'jsonwebtoken';
import { env, slackConfigured } from '../config/env.js';
import { prisma } from '../lib/prisma.js';
import { decrypt, encrypt } from '../lib/crypto.js';
import { redis } from '../lib/redis.js';
import { createLogger } from '../lib/logger.js';
import { badRequest } from '../lib/httpError.js';

const log = createLogger('slack');

export const slackOAuthAvailable = () =>
  slackConfigured || Boolean(env.SLACK_BOT_TOKEN) || Boolean(env.SLACK_WEBHOOK_URL);

/** Signed, short-lived `state` param so the callback can't be forged. */
export function createOAuthState(userId: string): string {
  return jwt.sign({ sub: userId, purpose: 'slack-oauth' }, env.JWT_SECRET, {
    expiresIn: '10m',
  });
}

export function verifyOAuthState(state: string): string {
  try {
    const payload = jwt.verify(state, env.JWT_SECRET) as { sub: string; purpose: string };
    if (payload.purpose !== 'slack-oauth') throw new Error('wrong purpose');
    return payload.sub;
  } catch {
    throw badRequest('Invalid or expired Slack OAuth state');
  }
}

export function buildAuthorizeUrl(userId: string): string {
  if (!slackConfigured) {
    throw badRequest(
      'Slack OAuth is not configured. Set SLACK_CLIENT_ID and SLACK_CLIENT_SECRET.',
    );
  }
  const params = new URLSearchParams({
    client_id: env.SLACK_CLIENT_ID!,
    scope: env.SLACK_SCOPES,
    redirect_uri: env.SLACK_REDIRECT_URI,
    state: createOAuthState(userId),
  });
  return `https://slack.com/oauth/v2/authorize?${params.toString()}`;
}

interface SlackOAuthResponse {
  ok: boolean;
  error?: string;
  access_token?: string;
  token_type?: string;
  scope?: string;
  team?: { id: string; name: string };
  incoming_webhook?: { channel: string; channel_id: string; url: string };
  authed_user?: { id: string };
}

export async function exchangeCode(code: string): Promise<SlackOAuthResponse> {
  const body = new URLSearchParams({
    client_id: env.SLACK_CLIENT_ID!,
    client_secret: env.SLACK_CLIENT_SECRET!,
    code,
    redirect_uri: env.SLACK_REDIRECT_URI,
  });

  const res = await fetch('https://slack.com/api/oauth.v2.access', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });
  const json = (await res.json()) as SlackOAuthResponse;
  if (!json.ok) throw badRequest(`Slack rejected the authorization: ${json.error}`);
  return json;
}

export async function saveIntegration(userId: string, oauth: SlackOAuthResponse) {
  const team = oauth.team ?? { id: 'unknown', name: 'Slack workspace' };
  const channelId =
    oauth.incoming_webhook?.channel_id || env.SLACK_DEFAULT_CHANNEL || '';
  const channelName = oauth.incoming_webhook?.channel || null;

  // Prefer the incoming webhook URL captured at install time: posting to it
  // needs no channel lookup and works in every plan.
  const tokenToStore = oauth.incoming_webhook?.url || oauth.access_token || '';

  await prisma.slackIntegration.upsert({
    where: { userId },
    create: {
      userId,
      teamId: team.id,
      teamName: team.name,
      channelId: channelName || channelId || 'incoming-webhook',
      channelName,
      botTokenEnc: encrypt(tokenToStore),
      scope: oauth.scope ?? env.SLACK_SCOPES,
    },
    update: {
      teamId: team.id,
      teamName: team.name,
      channelId: channelName || channelId || 'incoming-webhook',
      channelName,
      botTokenEnc: encrypt(tokenToStore),
      scope: oauth.scope ?? env.SLACK_SCOPES,
      connectedAt: new Date(),
      revokedAt: null,
    },
  });

  log.info(`Slack connected for user ${userId} (${team.name})`);
}

export async function disconnect(userId: string) {
  await prisma.slackIntegration
    .delete({ where: { userId } })
    .catch(() => undefined);
}

/** Returns the stored token: either an incoming-webhook URL or an xoxb token. */
function storedCredential(integration: {
  botTokenEnc: string;
  channelId: string;
}): { kind: 'webhook' | 'token'; value: string; channelId: string } | null {
  try {
    const value = decrypt(integration.botTokenEnc);
    if (value.startsWith('https://hooks.slack.com/')) {
      return { kind: 'webhook', value, channelId: integration.channelId };
    }
    if (value.startsWith('xox')) {
      return { kind: 'token', value, channelId: integration.channelId };
    }
    return null;
  } catch (err) {
    log.warn('could not decrypt Slack credential', (err as Error).message);
    return null;
  }
}

async function post(
  cred: { kind: 'webhook' | 'token'; value: string; channelId: string },
  text: string,
  blocks?: unknown[],
): Promise<{ ok: boolean; error?: string }> {
  if (cred.kind === 'webhook') {
    const res = await fetch(cred.value, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, blocks }),
    });
    return { ok: res.ok, error: res.ok ? undefined : `webhook ${res.status}` };
  }

  const res = await fetch('https://slack.com/api/chat.postMessage', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      Authorization: `Bearer ${cred.value}`,
    },
    body: JSON.stringify({ channel: cred.channelId, text, blocks }),
  });
  const json = (await res.json()) as { ok: boolean; error?: string };
  return json;
}

export interface RateLimitContext {
  userId: string;
  senderId: string;
  senderEmail: string;
  bucket: number;
  limit: number;
  used: number;
  resetsAt: Date;
  queuedAfterWindow: number;
}

/**
 * Sends the "hourly limit reached" Slack message.
 *
 * De-duplicated per (sender, hour window) with SET NX so a burst of 1000
 * rate-limited jobs produces exactly one notification, not 1000.
 *
 * Target resolution order:
 *   1. the user's SlackIntegration row (OAuth — token/webhook encrypted in DB)
 *   2. SLACK_BOT_TOKEN + SLACK_DEFAULT_CHANNEL (env fallback)
 *   3. SLACK_WEBHOOK_URL (env fallback)
 * If none of them exist the hit is silently skipped — no crash, no spam.
 */
export async function notifyRateLimitHit(ctx: RateLimitContext): Promise<void> {
  const dedupeKey = `slack:notify:${ctx.senderId}:${ctx.bucket}`;

  const integration = await prisma.slackIntegration.findUnique({
    where: { userId: ctx.userId },
  });

  let target = integration ? storedCredential(integration) : null;

  if (!target && env.SLACK_BOT_TOKEN && env.SLACK_DEFAULT_CHANNEL) {
    target = {
      kind: 'token' as const,
      value: env.SLACK_BOT_TOKEN,
      channelId: env.SLACK_DEFAULT_CHANNEL,
    };
  }

  if (!target && env.SLACK_WEBHOOK_URL) {
    target = { kind: 'webhook' as const, value: env.SLACK_WEBHOOK_URL, channelId: '' };
  }

  if (!target) {
    // No OAuth integration and no env fallback — skip quietly.
    log.debug(`rate limit hit for ${ctx.senderEmail}, no Slack target configured — skipping notify`);
    return;
  }

  const claimed = await redis.set(dedupeKey, '1', 'EX', 7200, 'NX');
  if (claimed !== 'OK') {
    log.debug(`rate limit notification already sent for ${ctx.senderEmail} this window`);
    return;
  }

  const text =
    `🚦 Hourly email limit reached for *${ctx.senderEmail}*\n` +
    `• Limit: ${ctx.limit}/hour (used ${ctx.used})\n` +
    `• Window resets: ${ctx.resetsAt.toISOString()}\n` +
    `• ${ctx.queuedAfterWindow} queued email(s) will resume automatically in the next window.`;

  const blocks = [
    { type: 'header', text: { type: 'plain_text', text: '🚦 Hourly email limit reached' } },
    {
      type: 'section',
      fields: [
        { type: 'mrkdwn', text: `*Sender*\n${ctx.senderEmail}` },
        { type: 'mrkdwn', text: `*Limit*\n${ctx.limit} / hour` },
        { type: 'mrkdwn', text: `*Resets*\n${ctx.resetsAt.toUTCString()}` },
        { type: 'mrkdwn', text: `*Deferred*\n${ctx.queuedAfterWindow} email(s)` },
      ],
    },
    {
      type: 'context',
      elements: [
        { type: 'mrkdwn', text: 'Jobs were delayed into the next window — nothing was dropped.' },
      ],
    },
  ];

  try {
    const result = await post(target, text, blocks);
    if (!result.ok) {
      log.warn('Slack post failed', result.error);
      await redis.del(dedupeKey); // allow a retry next time
    } else {
      log.info(`Slack notification sent for ${ctx.senderEmail}`);
    }
  } catch (err) {
    log.warn('Slack notification error', (err as Error).message);
    await redis.del(dedupeKey).catch(() => undefined);
  }
}

export async function getSlackStatus(userId: string) {
  const integration = await prisma.slackIntegration.findUnique({ where: { userId } });
  return {
    connected: Boolean(integration),
    configured: slackOAuthAvailable(),
    teamName: integration?.teamName ?? null,
    channel: integration?.channelName ?? integration?.channelId ?? null,
    connectedAt: integration?.connectedAt?.toISOString() ?? null,
  };
}
