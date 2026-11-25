import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import morgan from 'morgan';
import { createBullBoard } from '@bull-board/api';
import { BullMQAdapter } from '@bull-board/api/bullMQAdapter';
import { ExpressAdapter } from '@bull-board/express';
import { env, isProd } from './config/env.js';
import { emailQueue } from './queue/emailQueue.js';
import { errorHandler, notFoundHandler } from './middleware/error.js';
import { authRouter } from './routes/auth.js';
import { sendersRouter } from './routes/senders.js';
import { batchesRouter } from './routes/batches.js';
import { emailsRouter } from './routes/emails.js';
import { slackRouter } from './routes/slack.js';
import { elasticAvailable } from './lib/elastic.js';

export function createApp() {
  const app = express();

  app.set('trust proxy', 1);
  app.use(helmet({ contentSecurityPolicy: false, crossOriginEmbedderPolicy: false }));
  app.use(
    cors({
      origin: [env.FRONTEND_URL],
      credentials: true,
    }),
  );
  app.use(express.json({ limit: '8mb' }));
  app.use(express.urlencoded({ extended: true }));
  app.use(cookieParser());
  if (!isProd) app.use(morgan('dev'));

  app.get('/api/health', async (_req, res) => {
    const counts = await emailQueue
      .getJobCounts('waiting', 'active', 'delayed', 'completed', 'failed')
      .catch(() => null);
    res.json({
      ok: true,
      uptimeSec: Math.round(process.uptime()),
      queue: counts,
      elastic: await elasticAvailable(),
    });
  });

  app.use('/api/auth', authRouter);
  app.use('/api/senders', sendersRouter);
  app.use('/api/batches', batchesRouter);
  app.use('/api/emails', emailsRouter);
  app.use('/api/slack', slackRouter);

  app.get('/api/queue/stats', async (_req, res) => {
    const counts = await emailQueue.getJobCounts(
      'waiting',
      'active',
      'delayed',
      'completed',
      'failed',
      'paused',
    );
    res.json({ counts, config: { concurrency: env.WORKER_CONCURRENCY, minDelayMs: env.MIN_DELAY_BETWEEN_EMAILS_MS, hourlyLimit: env.MAX_EMAILS_PER_HOUR, scope: env.RATE_LIMIT_SCOPE } });
  });

  // Live BullMQ dashboard (real-time queue visibility requirement).
  const serverAdapter = new ExpressAdapter();
  serverAdapter.setBasePath('/admin/queues');
  createBullBoard({
    queues: [new BullMQAdapter(emailQueue)],
    serverAdapter,
    options: { uiConfig: { boardTitle: 'Outbox Email Queue' } },
  });
  app.use('/admin/queues', serverAdapter.getRouter());

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
