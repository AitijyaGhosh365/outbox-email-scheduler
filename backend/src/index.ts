import { createApp } from './app.js';
import { env } from './config/env.js';
import { prisma } from './lib/prisma.js';
import { redis } from './lib/redis.js';
import { ensureIndex } from './lib/elastic.js';
import { getTransporter } from './lib/mailer.js';
import { createLogger } from './lib/logger.js';
import { recoverOrphanedJobs } from './services/scheduler.js';

const log = createLogger('api');

async function main() {
  // Fail fast if the database is unreachable.
  await prisma.$queryRaw`SELECT 1`;

  // Warm the SMTP transport so Ethereal test creds exist before the first send.
  getTransporter()
    .then(() => log.info('SMTP transport ready (Ethereal)'))
    .catch((err) => log.error('SMTP transport unavailable', (err as Error).message));

  // Create the search index if it does not exist yet (non-fatal).
  void ensureIndex();

  // Restart repair: re-attach delayed jobs that lost their Redis entry.
  recoverOrphanedJobs()
    .then(({ checked, readded }) =>
      log.info(`startup recovery: checked ${checked}, re-added ${readded}`),
    )
    .catch((err) => log.error('startup recovery failed', (err as Error).message));

  const app = createApp();
  const server = app.listen(env.PORT, () => {
    log.info(`API listening on http://localhost:${env.PORT}`);
    log.info(`BullMQ dashboard: http://localhost:${env.PORT}/admin/queues`);
    log.info(`CORS origin: ${env.FRONTEND_URL}`);
  });

  const shutdown = async (signal: string) => {
    log.info(`${signal} received — shutting down`);
    server.close();
    await prisma.$disconnect().catch(() => undefined);
    redis.disconnect();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

main().catch((err) => {
  log.error('failed to start API', (err as Error).stack ?? String(err));
  process.exit(1);
});
