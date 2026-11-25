import { Router } from 'express';
import { z } from 'zod';
import { EmailStatus, Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma.js';
import { requireAuth, requireUser } from '../middleware/auth.js';
import { badRequest, notFound } from '../lib/httpError.js';
import { searchEmailIds, stripHtml, deleteEmailDoc } from '../lib/elastic.js';
import { emailQueue, jobIdFor } from '../queue/emailQueue.js';
import { enqueueEmails } from '../services/scheduler.js';

export const emailsRouter = Router();
emailsRouter.use(requireAuth);

const listQuery = z.object({
  tab: z.enum(['scheduled', 'sent', 'all']).default('scheduled'),
  q: z.string().trim().max(200).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(50),
  senderId: z.string().optional(),
  batchId: z.string().optional(),
});

type Row = Prisma.ScheduledEmailGetPayload<{ include: { sender: true } }>;

function serialize(row: Row) {
  return {
    id: row.id,
    batchId: row.batchId,
    toEmail: row.toEmail,
    toName: row.toName,
    subject: row.subject,
    preview: stripHtml(row.body).replace(/\s+/g, ' ').slice(0, 140),
    status: row.status,
    starred: row.starred,
    scheduledAt: row.scheduledAt.toISOString(),
    sentAt: row.sentAt?.toISOString() ?? null,
    senderEmail: row.sender.email,
    senderName: row.sender.name,
    messageId: row.messageId,
    previewUrl: row.previewUrl,
    error: row.error,
    attempts: row.attempts,
  };
}

const scheduledStatuses: EmailStatus[] = [EmailStatus.SCHEDULED, EmailStatus.SENDING];
const sentStatuses: EmailStatus[] = [EmailStatus.SENT, EmailStatus.FAILED];

function statusWhere(tab: 'scheduled' | 'sent' | 'all'): Prisma.ScheduledEmailWhereInput {
  if (tab === 'scheduled') return { status: { in: scheduledStatuses } };
  if (tab === 'sent') return { status: { in: sentStatuses } };
  return {};
}

emailsRouter.get('/', async (req, res, next) => {
  try {
    const user = requireUser(req);
    const { tab, q, page, pageSize, senderId, batchId } = listQuery.parse(req.query);

    const baseWhere: Prisma.ScheduledEmailWhereInput = {
      userId: user.id,
      ...statusWhere(tab),
      ...(senderId ? { senderId } : {}),
      ...(batchId ? { batchId } : {}),
    };

    // With a query string we try Elasticsearch first and fall back to Postgres
    // LIKE so search still works when ES is down.
    if (q) {
      const esResult = await searchEmailIds({
        q,
        userId: user.id,
        statuses: tab === 'scheduled' ? ['SCHEDULED', 'SENDING'] : tab === 'sent' ? ['SENT', 'FAILED'] : undefined,
        from: (page - 1) * pageSize,
        size: pageSize,
      });

      if (esResult && esResult.ids.length > 0) {
        const rows = await prisma.scheduledEmail.findMany({
          where: {
            ...baseWhere,
            id: { in: esResult.ids },
          },
          include: { sender: true },
        });
        const byId = new Map(rows.map((r) => [r.id, r]));
        const ordered = esResult.ids.map((id) => byId.get(id)).filter((r): r is Row => Boolean(r));
        return res.json({
          items: ordered.map(serialize),
          total: esResult.total,
          page,
          pageSize,
          source: 'elasticsearch',
        });
      }

      // ES down OR zero hits (e.g. rows that were seeded before indexing
      // existed) → transparent Postgres fallback.
      baseWhere.OR = [
        { toEmail: { contains: q, mode: 'insensitive' } },
        { toName: { contains: q, mode: 'insensitive' } },
        { subject: { contains: q, mode: 'insensitive' } },
        { body: { contains: q, mode: 'insensitive' } },
      ];
    }

    const [total, rows] = await Promise.all([
      prisma.scheduledEmail.count({ where: baseWhere }),
      prisma.scheduledEmail.findMany({
        where: baseWhere,
        include: { sender: true },
        orderBy:
          tab === 'sent'
            ? [{ sentAt: 'desc' }, { scheduledAt: 'desc' }]
            : [{ scheduledAt: 'asc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);

    res.json({
      items: rows.map(serialize),
      total,
      page,
      pageSize,
      source: q ? 'postgres-fallback' : 'postgres',
    });
  } catch (err) {
    next(err);
  }
});

emailsRouter.get('/:id', async (req, res, next) => {
  try {
    const user = requireUser(req);
    const row = await prisma.scheduledEmail.findFirst({
      where: { id: req.params.id, userId: user.id },
      include: { sender: true, batch: true },
    });
    if (!row) throw notFound('Email not found');

    res.json({
      ...serialize(row),
      body: row.body,
      batch: {
        id: row.batch.id,
        totalLeads: row.batch.totalLeads,
        subject: row.batch.subject,
        startAt: row.batch.startAt.toISOString(),
        delayMs: row.batch.delayMs,
        hourlyLimit: row.batch.hourlyLimit,
      },
    });
  } catch (err) {
    next(err);
  }
});

emailsRouter.post('/:id/cancel', async (req, res, next) => {
  try {
    const user = requireUser(req);
    const row = await prisma.scheduledEmail.findFirst({
      where: { id: req.params.id, userId: user.id },
    });
    if (!row) throw notFound('Email not found');
    if (!scheduledStatuses.includes(row.status)) {
      throw badRequest('Only pending emails can be cancelled');
    }

    await emailQueue.remove(jobIdFor(row.id)).catch(() => undefined);
    const updated = await prisma.scheduledEmail.update({
      where: { id: row.id },
      data: { status: EmailStatus.CANCELLED },
    });
    void deleteEmailDoc(row.id);

    res.json({ ok: true, status: updated.status });
  } catch (err) {
    next(err);
  }
});

/** Toggle the star flag (design frames 2–4). */
emailsRouter.patch('/:id/star', async (req, res, next) => {
  try {
    const user = requireUser(req);
    const starred = z.boolean().parse(req.body?.starred);

    const row = await prisma.scheduledEmail.findFirst({
      where: { id: req.params.id, userId: user.id },
    });
    if (!row) throw notFound('Email not found');

    const updated = await prisma.scheduledEmail.update({
      where: { id: row.id },
      data: { starred },
    });

    res.json({ ok: true, starred: updated.starred });
  } catch (err) {
    next(err);
  }
});

/** Hard-delete an email (removes its delayed job + search document). */
emailsRouter.delete('/:id', async (req, res, next) => {
  try {
    const user = requireUser(req);
    const row = await prisma.scheduledEmail.findFirst({
      where: { id: req.params.id, userId: user.id },
    });
    if (!row) throw notFound('Email not found');
    if (scheduledStatuses.includes(row.status)) {
      throw badRequest('Pending emails must be cancelled before deleting');
    }

    await emailQueue.remove(jobIdFor(row.id)).catch(() => undefined);
    await prisma.scheduledEmail.delete({ where: { id: row.id } });
    void deleteEmailDoc(row.id);

    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

emailsRouter.post('/:id/retry', async (req, res, next) => {
  try {
    const user = requireUser(req);
    const row = await prisma.scheduledEmail.findFirst({
      where: { id: req.params.id, userId: user.id },
    });
    if (!row) throw notFound('Email not found');
    if (row.status !== EmailStatus.FAILED) {
      throw badRequest('Only failed emails can be retried');
    }

    const scheduledAt = new Date();
    await prisma.scheduledEmail.update({
      where: { id: row.id },
      data: {
        status: EmailStatus.SCHEDULED,
        scheduledAt,
        attempts: 0,
        error: null,
        sentAt: null,
      },
    });

    await enqueueEmails([
      {
        emailId: row.id,
        batchId: row.batchId,
        userId: row.userId,
        senderId: row.senderId,
        ordinal: row.ordinal,
        scheduledAt,
      },
    ]);

    res.json({ ok: true, status: 'SCHEDULED' });
  } catch (err) {
    next(err);
  }
});
