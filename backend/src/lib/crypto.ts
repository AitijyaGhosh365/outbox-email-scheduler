import crypto from 'node:crypto';
import { env } from '../config/env.js';

/**
 * AES-256-GCM helpers used to encrypt third-party tokens (Slack bot tokens)
 * before they touch the database.
 */

const deriveKey = (): Buffer => {
  const raw = env.ENCRYPTION_KEY ?? '';
  if (/^[0-9a-f]{64}$/i.test(raw)) return Buffer.from(raw, 'hex');
  if (raw.length >= 16) {
    // Derive a stable 32-byte key from an arbitrary passphrase.
    return crypto.scryptSync(raw, 'outbox-static-salt', 32);
  }
  if (env.NODE_ENV === 'production') {
    // eslint-disable-next-line no-console
    console.warn(
      '⚠️  ENCRYPTION_KEY is not set — deriving it from JWT_SECRET. Set a dedicated 64-char hex ENCRYPTION_KEY before production use.',
    );
  }
  // Last resort for local dev only — derived from JWT secret so it is at least
  // not a hardcoded constant.
  return crypto.scryptSync(env.JWT_SECRET, 'outbox-static-salt', 32);
};

const key = deriveKey();

export function encrypt(plain: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString('base64')}:${tag.toString('base64')}:${enc.toString('base64')}`;
}

export function decrypt(payload: string): string {
  const [version, ivB64, tagB64, dataB64] = payload.split(':');
  if (version !== 'v1' || !ivB64 || !tagB64 || !dataB64) {
    throw new Error('Malformed encrypted payload');
  }
  const decipher = crypto.createDecipheriv(
    'aes-256-gcm',
    key,
    Buffer.from(ivB64, 'base64'),
  );
  decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
  return Buffer.concat([
    decipher.update(Buffer.from(dataB64, 'base64')),
    decipher.final(),
  ]).toString('utf8');
}
