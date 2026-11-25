import { Router } from 'express';
import { env } from '../config/env.js';
import { prisma } from '../lib/prisma.js';
import { requireAuth, requireUser } from '../middleware/auth.js';
import { createLogger } from '../lib/logger.js';
import {
  buildAuthorizeUrl,
  disconnect,
  exchangeCode,
  getSlackStatus,
  saveIntegration,
  slackOAuthAvailable,
  verifyOAuthState,
} from '../services/slack.js';
import { HttpError } from '../lib/httpError.js';

const log = createLogger('slack-routes');
export const slackRouter = Router();

slackRouter.get('/status', requireAuth, async (req, res, next) => {
  try {
    const user = requireUser(req);
    res.json(await getSlackStatus(user.id));
  } catch (err) {
    next(err);
  }
});

/** Step 1 of the OAuth dance: bounce the browser to Slack. */
slackRouter.get('/connect', requireAuth, async (req, res, next) => {
  try {
    const user = requireUser(req);
    const url = buildAuthorizeUrl(user.id);
    res.redirect(url);
  } catch (err) {
    next(err);
  }
});

/** Step 2: Slack redirects back here with ?code & ?state. */
slackRouter.get('/oauth/callback', async (req, res, next) => {
  try {
    const { code, state, error } = req.query as Record<string, string | undefined>;

    if (error) {
      return res.redirect(`${env.FRONTEND_URL}/?slack=denied`);
    }
    if (!code || !state) {
      throw new HttpError(400, 'Missing Slack OAuth code/state');
    }

    const userId = verifyOAuthState(state);
    const oauth = await exchangeCode(code);
    await saveIntegration(userId, oauth);

    log.info(`slack oauth completed for user ${userId}`);
    res.redirect(`${env.FRONTEND_URL}/?slack=connected`);
  } catch (err) {
    log.warn('slack oauth callback failed', (err as Error).message);
    res.redirect(`${env.FRONTEND_URL}/?slack=error`);
  }
});

slackRouter.post('/disconnect', requireAuth, async (req, res, next) => {
  try {
    const user = requireUser(req);
    await disconnect(user.id);
    res.json({ ok: true, connected: false });
  } catch (err) {
    next(err);
  }
});

/** Sends a real message so the reviewer can verify the integration end-to-end. */
slackRouter.post('/test', requireAuth, async (req, res, next) => {
  try {
    const user = requireUser(req);
    const integration = await prisma.slackIntegration.findUnique({
      where: { userId: user.id },
    });

    if (!integration && !slackOAuthAvailable()) {
      throw new HttpError(400, 'Slack is not connected or configured', {
        code: 'SLACK_NOT_CONNECTED',
      });
    }

    // Reuse the rate-limit notifier with a synthetic context so the exact same
    // code path used in production is what the demo exercises.
    const sender = await prisma.sender.findFirst({ where: { userId: user.id } });
    const { notifyRateLimitHit } = await import('../services/slack.js');
    const bucket = Math.floor(Date.now() / 3_600_000);

    await notifyRateLimitHit({
      userId: user.id,
      senderId: `test-${sender?.id ?? 'sender'}-${Date.now()}`,
      senderEmail: sender?.email ?? user.email,
      bucket,
      limit: env.MAX_EMAILS_PER_HOUR,
      used: env.MAX_EMAILS_PER_HOUR,
      resetsAt: new Date((bucket + 1) * 3_600_000),
      queuedAfterWindow: 0,
    });

    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});
