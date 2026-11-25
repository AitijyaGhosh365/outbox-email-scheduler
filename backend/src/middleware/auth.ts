import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { env, isProd } from '../config/env.js';
import { prisma } from '../lib/prisma.js';
import { HttpError, unauthorized } from '../lib/httpError.js';

export const SESSION_COOKIE = 'outbox_session';

export interface SessionPayload {
  sub: string;
  email?: string;
}

export type AuthedUser = {
  id: string;
  email: string;
  name: string;
  avatarUrl: string | null;
};

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: AuthedUser;
    }
  }
}

export function signSession(payload: SessionPayload): string {
  return jwt.sign(payload, env.JWT_SECRET, {
    expiresIn: `${env.SESSION_TTL_HOURS}h`,
  });
}

export const sessionCookieOptions = {
  httpOnly: true,
  sameSite: 'lax' as const,
  secure: isProd,
  path: '/',
  maxAge: env.SESSION_TTL_HOURS * 60 * 60 * 1000,
};

export async function requireAuth(req: Request, _res: Response, next: NextFunction) {
  try {
    const token = req.cookies?.[SESSION_COOKIE] as string | undefined;
    if (!token) throw unauthorized();

    let payload: SessionPayload;
    try {
      payload = jwt.verify(token, env.JWT_SECRET) as SessionPayload;
    } catch {
      throw unauthorized('Session expired');
    }

    const user = await prisma.user.findUnique({
      where: { id: payload.sub },
      select: { id: true, email: true, name: true, avatarUrl: true },
    });
    if (!user) throw unauthorized('User no longer exists');

    req.user = user;
    next();
  } catch (err) {
    next(err);
  }
}

export function requireUser(req: Request): AuthedUser {
  if (!req.user) throw new HttpError(401, 'Not authenticated', { code: 'UNAUTHORIZED' });
  return req.user;
}
