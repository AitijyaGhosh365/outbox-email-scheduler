import { Router } from 'express';
import { OAuth2Client } from 'google-auth-library';
import { env, googleConfigured } from '../config/env.js';
import { prisma } from '../lib/prisma.js';
import { badRequest, HttpError } from '../lib/httpError.js';
import { createLogger } from '../lib/logger.js';
import {
  requireAuth,
  requireUser,
  SESSION_COOKIE,
  sessionCookieOptions,
  signSession,
} from '../middleware/auth.js';
import { getSlackStatus, slackOAuthAvailable } from '../services/slack.js';
import { getQuotaSnapshot } from '../services/rateLimit.js';
import { EmailStatus } from '@prisma/client';

const log = createLogger('auth');
export const authRouter = Router();

const oauthClient = () =>
  new OAuth2Client({
    clientId: env.GOOGLE_CLIENT_ID,
    clientSecret: env.GOOGLE_CLIENT_SECRET,
    redirectUri: env.GOOGLE_CALLBACK_URL,
  });

authRouter.get('/config', (_req, res) => {
  res.json({
    google: googleConfigured,
    devLogin: env.NODE_ENV !== 'production' && process.env.ENABLE_DEV_LOGIN === 'true',
    slack: slackOAuthAvailable(),
  });
});

authRouter.get('/google', (req, res, next) => {
  try {
    if (!googleConfigured) {
      throw new HttpError(503, 'Google OAuth is not configured (GOOGLE_CLIENT_ID / SECRET missing)', {
        code: 'OAUTH_NOT_CONFIGURED',
      });
    }
    const url = oauthClient().generateAuthUrl({
      access_type: 'offline',
      prompt: 'select_account',
      scope: ['openid', 'email', 'profile'],
    });
    res.redirect(url);
  } catch (err) {
    next(err);
  }
});

authRouter.get('/google/callback', async (req, res) => {
  try {
    const code = req.query.code as string | undefined;
    if (!code) throw badRequest('Missing authorization code');
    if (!googleConfigured) throw badRequest('Google OAuth is not configured');

    const client = oauthClient();
    const { tokens } = await client.getToken(code);
    if (!tokens.id_token) throw badRequest('Google did not return an ID token');

    const ticket = await client.verifyIdToken({
      idToken: tokens.id_token,
      audience: env.GOOGLE_CLIENT_ID!,
    });
    const payload = ticket.getPayload();
    if (!payload?.email) throw badRequest('Google account has no email');

    const user = await prisma.user.upsert({
      where: { email: payload.email },
      create: {
        googleId: payload.sub,
        email: payload.email,
        name: payload.name || payload.email.split('@')[0],
        avatarUrl: payload.picture ?? null,
      },
      update: {
        googleId: payload.sub,
        name: payload.name || undefined,
        avatarUrl: payload.picture ?? undefined,
      },
    });

    // Every user gets a default sender based on their Google address.
    const existingSender = await prisma.sender.findFirst({
      where: { userId: user.id, email: payload.email },
    });
    if (!existingSender) {
      const hasDefault = await prisma.sender.count({ where: { userId: user.id } });
      await prisma.sender.create({
        data: {
          userId: user.id,
          email: payload.email,
          name: user.name,
          isDefault: hasDefault === 0,
        },
      });
    }

    res.cookie(SESSION_COOKIE, signSession({ sub: user.id, email: user.email }), sessionCookieOptions);
    log.info(`google login: ${user.email}`);
    res.redirect(`${env.FRONTEND_URL}/`);
  } catch (err) {
    log.warn('google callback failed', (err as Error).message);
    res.redirect(`${env.FRONTEND_URL}/login?error=google_auth_failed`);
  }
});

/**
 * Development-only sign-in so the app can be exercised before Google OAuth
 * credentials are dropped in. Hard-disabled in production and off unless
 * ENABLE_DEV_LOGIN=true.
 */
authRouter.post('/dev-login', async (req, res, next) => {
  try {
    const enabled =
      env.NODE_ENV !== 'production' && process.env.ENABLE_DEV_LOGIN === 'true';
    if (!enabled) throw new HttpError(404, 'Not found', { code: 'NOT_FOUND' });

    const email = String(req.body?.email || 'oliver.brown@domain.io').toLowerCase();
    const name = String(req.body?.name || 'Oliver Brown');

    const user = await prisma.user.upsert({
      where: { email },
      create: { email, name, avatarUrl: null },
      update: { name },
    });

    const sender = await prisma.sender.findFirst({ where: { userId: user.id } });
    if (!sender) {
      await prisma.sender.create({
        data: { userId: user.id, email, name, isDefault: true },
      });
    }

    res.cookie(SESSION_COOKIE, signSession({ sub: user.id, email: user.email }), sessionCookieOptions);
    res.json({ ok: true, user });
  } catch (err) {
    next(err);
  }
});

authRouter.post('/logout', (req, res) => {
  res.clearCookie(SESSION_COOKIE, { ...sessionCookieOptions, maxAge: undefined });
  res.json({ ok: true });
});

authRouter.get('/me', requireAuth, async (req, res, next) => {
  try {
    const user = requireUser(req);
    const [senders, scheduled, sent, failed, slack] = await Promise.all([
      prisma.sender.findMany({
        where: { userId: user.id },
        orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
        select: { id: true, email: true, name: true, isDefault: true, hourlyLimit: true },
      }),
      prisma.scheduledEmail.count({
        where: { userId: user.id, status: { in: [EmailStatus.SCHEDULED, EmailStatus.SENDING] } },
      }),
      prisma.scheduledEmail.count({ where: { userId: user.id, status: EmailStatus.SENT } }),
      prisma.scheduledEmail.count({ where: { userId: user.id, status: EmailStatus.FAILED } }),
      getSlackStatus(user.id),
    ]);

    const defaultSender = senders.find((s) => s.isDefault) ?? senders[0] ?? null;
    const quota = defaultSender
      ? await getQuotaSnapshot(defaultSender.id, defaultSender.hourlyLimit).catch(() => null)
      : null;

    res.json({
      user,
      senders,
      counts: { scheduled, sent, failed },
      slack,
      quota,
      defaults: {
        delayMs: env.MIN_DELAY_BETWEEN_EMAILS_MS,
        hourlyLimit: env.MAX_EMAILS_PER_HOUR,
        rateLimitScope: env.RATE_LIMIT_SCOPE,
        maxLeadsPerBatch: env.MAX_LEADS_PER_BATCH,
      },
    });
  } catch (err) {
    next(err);
  }
});
