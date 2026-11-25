import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma.js';
import { requireAuth, requireUser } from '../middleware/auth.js';
import { badRequest, notFound } from '../lib/httpError.js';

export const sendersRouter = Router();
sendersRouter.use(requireAuth);

const createSchema = z.object({
  email: z.string().email(),
  name: z.string().trim().min(1).max(80),
  hourlyLimit: z.coerce.number().int().min(1).max(100_000).optional(),
  isDefault: z.boolean().optional(),
});

sendersRouter.get('/', async (req, res, next) => {
  try {
    const user = requireUser(req);
    const senders = await prisma.sender.findMany({
      where: { userId: user.id },
      orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
    });
    res.json({ items: senders });
  } catch (err) {
    next(err);
  }
});

sendersRouter.post('/', async (req, res, next) => {
  try {
    const user = requireUser(req);
    const input = createSchema.parse(req.body);

    const existing = await prisma.sender.count({ where: { userId: user.id } });
    const sender = await prisma.sender.create({
      data: {
        userId: user.id,
        email: input.email.toLowerCase(),
        name: input.name,
        hourlyLimit: input.hourlyLimit,
        isDefault: input.isDefault ?? existing === 0,
      },
    });

    res.status(201).json(sender);
  } catch (err) {
    next(err);
  }
});

sendersRouter.patch('/:id', async (req, res, next) => {
  try {
    const user = requireUser(req);
    const input = z
      .object({
        name: z.string().trim().min(1).max(80).optional(),
        hourlyLimit: z.coerce.number().int().min(1).max(100_000).nullable().optional(),
        isDefault: z.boolean().optional(),
      })
      .parse(req.body);

    const sender = await prisma.sender.findFirst({
      where: { id: req.params.id, userId: user.id },
    });
    if (!sender) throw notFound('Sender not found');

    const updated = await prisma.$transaction(async (tx) => {
      if (input.isDefault) {
        await tx.sender.updateMany({ where: { userId: user.id }, data: { isDefault: false } });
      }
      return tx.sender.update({
        where: { id: sender.id },
        data: {
          name: input.name,
          hourlyLimit: input.hourlyLimit,
          isDefault: input.isDefault,
        },
      });
    });

    res.json(updated);
  } catch (err) {
    next(err);
  }
});

sendersRouter.delete('/:id', async (req, res, next) => {
  try {
    const user = requireUser(req);
    const sender = await prisma.sender.findFirst({
      where: { id: req.params.id, userId: user.id },
    });
    if (!sender) throw notFound('Sender not found');

    const remaining = await prisma.sender.count({ where: { userId: user.id } });
    if (remaining <= 1) throw badRequest('You must keep at least one sender');

    await prisma.sender.delete({ where: { id: sender.id } });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});
