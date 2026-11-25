/**
 * PM2 process file — runs API, worker and frontend as background daemons
 * that survive terminal close / crashes (and reboots after `pm2 save` +
 * `pm2 startup`).
 *
 *   pm2 start ecosystem.config.cjs
 *   pm2 logs | status | restart all | save
 */
module.exports = {
  apps: [
    {
      name: 'outbox-api',
      cwd: './backend',
      script: 'node_modules/tsx/dist/cli.mjs',
      args: 'watch src/index.ts',
      interpreter: 'node',
      env: { NODE_ENV: 'development' },
    },
    {
      name: 'outbox-worker',
      cwd: './backend',
      script: 'node_modules/tsx/dist/cli.mjs',
      args: 'watch src/worker.ts',
      interpreter: 'node',
      env: { NODE_ENV: 'development' },
    },
    {
      name: 'outbox-web',
      cwd: './frontend',
      script: 'node_modules/vite/bin/vite.js',
      interpreter: 'node',
    },
  ],
};
