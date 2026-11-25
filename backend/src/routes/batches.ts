import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma.js';
import { requireAuth, requireUser } from '../middleware/auth.js';
import { env } from '../config/env.js';
import { createBatchAndSchedule } from '../services/scheduler.js';
import { badRequest } from '../lib/httpError.js';
import { getQuotaSnapshot } from '../services/rateLimit.js';

export const batchesRouter = Router();
batchesRouter.use(requireAuth);

const recipientSchema = z.object({
  email: z.string().email(),
  name: z.string().trim().max(120).optional().nullable(),
});

const createSchema = z.object({
  subject: z.string().trim().min(1, 'Subject is required').max(300),
  html: z.string().min(1, 'Email body is required'),
  startAt: z.coerce.date(),
  delayMs: z.coerce.number().int().min(0).max(24 * 60 * 60 * 1000).default(2000),
  hourlyLimit: z.coerce.number().int().min(1).max(100_000).default(200),
  senderId: z.string().optional(),
  recipients: z.array(recipientSchema).min(1, 'At least one recipient is required'),
});

batchesRouter.post('/', async (req, res, next) => {
  try {
    const user = requireUser(req);
    const input = createSchema.parse(req.body);

    if (input.recipients.length > env.MAX_LEADS_PER_BATCH) {
      throw badRequest(`Too many recipients (max ${env.MAX_LEADS_PER_BATCH} per batch)`);
    }

    const { batch, scheduledCount } = await createBatchAndSchedule(user.id, {
      subject: input.subject,
      html: input.html,
      startAt: input.startAt,
      delayMs: input.delayMs,
      hourlyLimit: input.hourlyLimit,
      senderId: input.senderId,
      recipients: input.recipients,
    });

    res.status(201).json({
      id: batch.id,
      subject: batch.subject,
      totalLeads: batch.totalLeads,
      scheduledCount,
      startAt: batch.startAt.toISOString(),
      delayMs: batch.delayMs,
      hourlyLimit: batch.hourlyLimit,
      status: batch.status,
    });
  } catch (err) {
    next(err);
  }
});

batchesRouter.get('/', async (req, res, next) => {
  try {
    const user = requireUser(req);
    const batches = await prisma.emailBatch.findMany({
      where: { userId: user.id },
      orderBy: { createdAt: 'desc' },
      take: 20,
      include: {
        sender: { select: { email: true, name: true } },
        _count: { select: { emails: true } },
      },
    });
    res.json({
      items: batches.map((b) => ({
        id: b.id,
        subject: b.subject,
        totalLeads: b.totalLeads,
        scheduled: b._count.emails,
        startAt: b.startAt.toISOString(),
        delayMs: b.delayMs,
        hourlyLimit: b.hourlyLimit,
        status: b.status,
        sender: b.sender,
        createdAt: b.createdAt.toISOString(),
      })),
    });
  } catch (err) {
    next(err);
  }
});

/** Current hour-window usage per sender — used by the compose screen banner. */
batchesRouter.get('/quota', async (req, res, next) => {
  try {
    const user = requireUser(req);
    const senders = await prisma.sender.findMany({ where: { userId: user.id } });
    const quotas = await Promise.all(
      senders.map(async (s) => ({
        senderId: s.id,
        email: s.email,
        ...(await getQuotaSnapshot(s.id, s.hourlyLimit)),
      })),
    );
    res.json({ quotas, scope: env.RATE_LIMIT_SCOPE });
  } catch (err) {
    next(err);
  }
});
