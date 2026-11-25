import nodemailer, { type Transporter } from 'nodemailer';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { env } from '../config/env.js';
import { createLogger } from './logger.js';

const log = createLogger('mailer');

const here = path.dirname(fileURLToPath(import.meta.url));
// backend/.ethereal-account.json — gitignored, keeps the same demo inbox across
// worker restarts so preview links in the dashboard never go stale.
const ACCOUNT_CACHE = path.resolve(here, '../../.ethereal-account.json');

let transporterPromise: Promise<Transporter> | null = null;
let fromAddress: string | null = null;

type CachedAccount = { user: string; pass: string; smtp: { host: string; port: number; secure: boolean } };

function readCachedAccount(): CachedAccount | null {
  try {
    return JSON.parse(readFileSync(ACCOUNT_CACHE, 'utf8')) as CachedAccount;
  } catch {
    return null;
  }
}

/**
 * Ethereal test SMTP.
 * - If ETHEREAL_USER/ETHEREAL_PASS are present we use them.
 * - Otherwise we create a throwaway test account once, cache it on disk and log
 *   the inbox URL, so the demo can open the "sent" mail for real.
 *
 * Test accounts ARE the safety net: nothing here can hit a real recipient
 * unless someone points SMTP_HOST at a real server.
 */
async function buildTransporter(): Promise<Transporter> {
  if (env.ETHEREAL_USER && env.ETHEREAL_PASS) {
    fromAddress = env.ETHEREAL_USER;
    return nodemailer.createTransport({
      host: env.SMTP_HOST,
      port: env.SMTP_PORT,
      secure: false,
      auth: { user: env.ETHEREAL_USER, pass: env.ETHEREAL_PASS },
    });
  }

  const cached = readCachedAccount();
  const account: CachedAccount =
    cached ?? ({ ...(await nodemailer.createTestAccount()) } as CachedAccount);

  if (!cached) {
    try {
      writeFileSync(ACCOUNT_CACHE, JSON.stringify(account, null, 2), 'utf8');
    } catch (err) {
      log.warn('could not cache Ethereal account', (err as Error).message);
    }
  }

  fromAddress = account.user;
  log.info(`Ethereal inbox: ${account.user} (login at https://ethereal.email/login)`);

  return nodemailer.createTransport({
    host: account.smtp.host,
    port: account.smtp.port,
    secure: account.smtp.secure,
    auth: { user: account.user, pass: account.pass },
  });
}

export function getTransporter(): Promise<Transporter> {
  if (!transporterPromise) {
    transporterPromise = buildTransporter().catch((err) => {
      transporterPromise = null;
      throw err;
    });
  }
  return transporterPromise;
}

export function getFromAddress(): string {
  return fromAddress ?? env.ETHEREAL_USER ?? 'no-reply@outbox.local';
}

export interface SendResult {
  messageId: string;
  previewUrl: string | null;
  accepted: string[];
  rejected: string[];
}

export async function sendMail(params: {
  from: string;
  fromName?: string;
  to: string;
  subject: string;
  html: string;
  text?: string;
  headers?: Record<string, string>;
}): Promise<SendResult> {
  const transporter = await getTransporter();
  const info = await transporter.sendMail({
    from: `"${params.fromName || env.MAIL_FROM_NAME}" <${params.from}>`,
    to: params.to,
    subject: params.subject,
    html: params.html,
    text: params.text,
    headers: params.headers,
  });

  const preview = nodemailer.getTestMessageUrl(info);
  return {
    messageId: info.messageId,
    previewUrl: preview ? String(preview) : null,
    accepted: (info.accepted as string[]) ?? [],
    rejected: (info.rejected as string[]) ?? [],
  };
}
