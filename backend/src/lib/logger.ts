import { env } from '../config/env.js';

type Level = 'debug' | 'info' | 'warn' | 'error';

const order: Record<Level, number> = { debug: 10, info: 20, warn: 30, error: 40 };
const min = order[env.LOG_LEVEL];

const secrets = [
  env.JWT_SECRET,
  env.GOOGLE_CLIENT_SECRET,
  env.SLACK_CLIENT_SECRET,
  env.SLACK_BOT_TOKEN,
  env.ETHEREAL_PASS,
  env.ENCRYPTION_KEY,
  env.POSTGRES_PASSWORD,
].filter((s): s is string => Boolean(s && s.length >= 6));

/** Strip credentials/keys out of anything we are about to log. */
export function redact(input: unknown): string {
  let text = typeof input === 'string' ? input : JSON.stringify(input);
  if (text === undefined) return String(input);
  for (const secret of secrets) text = text.split(secret).join('•••redacted•••');
  text = text.replace(/(xox[baprs]-)[A-Za-z0-9-]+/g, '$1•••');
  text = text.replace(/(password=)[^&"'\s]+/gi, '$1•••');
  text = text.replace(
    /("(?:password|token|secret|botToken|client_secret)"\s*:\s*")[^"]+"/gi,
    '$1•••"',
  );
  return text;
}

const emit = (level: Level, scope: string, msg: string, meta?: unknown) => {
  if (order[level] < min) return;
  const ts = new Date().toISOString();
  const line = `${ts} ${level.toUpperCase().padEnd(5)} [${scope}] ${msg}`;
  const out = meta === undefined ? line : `${line} ${redact(meta)}`;
  // eslint-disable-next-line no-console
  (level === 'error' ? console.error : console.log)(out);
};

export const createLogger = (scope: string) => ({
  debug: (msg: string, meta?: unknown) => emit('debug', scope, msg, meta),
  info: (msg: string, meta?: unknown) => emit('info', scope, msg, meta),
  warn: (msg: string, meta?: unknown) => emit('warn', scope, msg, meta),
  error: (msg: string, meta?: unknown) => emit('error', scope, msg, meta),
});

export const logger = createLogger('app');
