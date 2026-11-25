/**
 * Demo seed — creates the account from the design plus a couple of senders and
 * a handful of sample rows so the dashboard isn't empty on first load.
 *
 *   npm run seed
 *
 * To seed your real Google account instead of the design fixture:
 *   SEED_EMAIL=you@gmail.com npm run seed
 * (set it in .env as well, then the same account works on every run)
 *
 * Safe to re-run: everything is upserted on stable keys.
 */
import { PrismaClient, EmailStatus } from '@prisma/client';
import { indexEmail } from '../src/lib/elastic.js';

const prisma = new PrismaClient();

const DEMO_EMAIL = (process.env.SEED_EMAIL || 'oliver.brown@domain.io').toLowerCase();
const DEMO_NAME = process.env.SEED_NAME || 'Oliver Brown';

async function main() {
  const user = await prisma.user.upsert({
    where: { email: DEMO_EMAIL },
    create: { email: DEMO_EMAIL, name: DEMO_NAME },
    update: { name: DEMO_NAME },
  });

  const senders = [
    { email: DEMO_EMAIL, name: DEMO_NAME, isDefault: true },
    { email: 'sales@domain.io', name: 'Sales Team', isDefault: false },
  ];

  for (const s of senders) {
    await prisma.sender.upsert({
      where: { userId_email: { userId: user.id, email: s.email } },
      create: { userId: user.id, ...s },
      update: { name: s.name, isDefault: s.isDefault },
    });
  }

  const primary = await prisma.sender.findFirstOrThrow({
    where: { userId: user.id, isDefault: true },
  });

  // Seed batch ids are scoped to the user so the same seed can run for several
  // accounts without colliding on primary keys.
  const scheduledBatchId = `seed-scheduled-${user.id}`;
  const sentBatchId = `seed-sent-${user.id}`;

  // Skip when the account already has real batches (but always allow re-seeding
  // the seed batches themselves).
  const otherBatches = await prisma.emailBatch.count({
    where: { userId: user.id, id: { notIn: [scheduledBatchId, sentBatchId] } },
  });
  if (otherBatches > 0) {
    console.log('Seed: user already has batches, skipping sample rows.');
    return;
  }

  // Re-runnable: wipe the previous seed rows for this user, then recreate.
  await prisma.scheduledEmail.deleteMany({
    where: { batchId: { in: [scheduledBatchId, sentBatchId] } },
  });
  await prisma.emailBatch.deleteMany({
    where: { id: { in: [scheduledBatchId, sentBatchId] } },
  });

  const now = Date.now();
  const hour = 3_600_000;

  // ── 12 upcoming emails (scheduled) ──
  await prisma.emailBatch.create({
    data: {
      id: scheduledBatchId,
      userId: user.id,
      senderId: primary.id,
      subject: 'Meeting follow-up',
      body: '<p>Hi there, just wanted to follow up on our meeting. Let me know if Tuesday works.</p>',
      startAt: new Date(now + 2 * hour),
      delayMs: 120_000,
      hourlyLimit: 200,
      totalLeads: 12,
      status: 'SCHEDULED',
    },
  });

  const sampleLeads = [
    { email: 'john.smith@acme.com', name: 'John Smith' },
    { email: 'olive@bramble.io', name: 'Olive' },
    { email: 'sarah.wilson@northwind.co', name: 'Sarah Wilson' },
    { email: 'mike.chen@globex.com', name: 'Mike Chen' },
    { email: 'priya.nair@initech.dev', name: 'Priya Nair' },
    { email: 'tom.becker@umbrella.io', name: 'Tom Becker' },
    { email: 'lena.ortiz@soylent.co', name: 'Lena Ortiz' },
    { email: 'raj.patel@vertex.ai', name: 'Raj Patel' },
    { email: 'emma.dubois@lumiere.fr', name: 'Emma Dubois' },
    { email: 'noah.kim@hanul.kr', name: 'Noah Kim' },
    { email: 'sara.ahmed@nile.dev', name: 'Sara Ahmed' },
    { email: 'diogo.silva@atlantico.pt', name: 'Diogo Silva' },
  ];

  await prisma.scheduledEmail.createMany({
    data: sampleLeads.map((l, i) => ({
      batchId: scheduledBatchId,
      userId: user.id,
      senderId: primary.id,
      toEmail: l.email,
      toName: l.name,
      subject: 'Meeting follow-up',
      body: `<p>Hi ${l.name}, just wanted to follow up on our meeting.</p>`,
      scheduledAt: new Date(now + 2 * hour + i * 120_000),
      status: EmailStatus.SCHEDULED,
      ordinal: i,
      idempotencyKey: `${scheduledBatchId}:${l.email}`,
    })),
  });

  // ── sample sent history ──
  await prisma.emailBatch.create({
    data: {
      id: sentBatchId,
      userId: user.id,
      senderId: primary.id,
      subject: 'Project update',
      body: '<p>Thanks for the update, Sarah. Looks good!</p>',
      startAt: new Date(now - 48 * hour),
      delayMs: 120_000,
      hourlyLimit: 200,
      totalLeads: 4,
      status: 'COMPLETED',
    },
  });

  const sentSamples = [
    { email: 'sarah.wilson@northwind.co', name: 'Sarah Wilson', subject: 'Re: Project Update', body: '<p>Thanks for the update, Sarah. Looks good!</p>', status: EmailStatus.SENT, error: null },
    { email: 'support@domain.io', name: 'Support', subject: 'Issue with login', body: '<p>I am having trouble logging into the dashboard.</p>', status: EmailStatus.SENT, error: null },
    { email: 'bounced@invalid-domain.test', name: 'Bounced Lead', subject: 'Meeting follow-up', body: '<p>Hi, following up.</p>', status: EmailStatus.FAILED, error: '550 Recipient address rejected' },
    { email: 'mike.chen@globex.com', name: 'Mike Chen', subject: 'Re: Project Update', body: '<p>Great work on the launch!</p>', status: EmailStatus.SENT, error: null },
  ];

  await prisma.scheduledEmail.createMany({
    data: sentSamples.map((s, i) => ({
      batchId: sentBatchId,
      userId: user.id,
      senderId: primary.id,
      toEmail: s.email,
      toName: s.name,
      subject: s.subject,
      body: s.body,
      scheduledAt: new Date(now - (48 - i) * hour),
      sentAt: new Date(now - (48 - i) * hour + 30_000),
      status: s.status,
      error: s.error,
      ordinal: i,
      messageId: `<seed-${i}@outbox.local>`,
      idempotencyKey: `${sentBatchId}:${s.email}`,
    })),
  });

  console.log('Seed complete:');
  console.log(`  user:     ${user.email}`);
  console.log(`  senders:  ${senders.length}`);
  console.log(`  scheduled: ${sampleLeads.length}, sent history: ${sentSamples.length}`);

  // Index the sample rows so Elasticsearch search finds them immediately.
  const seededRows = await prisma.scheduledEmail.findMany({
    where: { batchId: { in: [scheduledBatchId, sentBatchId] } },
  });
  for (const row of seededRows) {
    await indexEmail({
      emailId: row.id,
      userId: row.userId,
      batchId: row.batchId,
      senderId: row.senderId,
      senderEmail: DEMO_EMAIL,
      toEmail: row.toEmail,
      toName: row.toName,
      subject: row.subject,
      body: row.body,
      status: row.status,
      scheduledAt: row.scheduledAt.toISOString(),
      sentAt: row.sentAt?.toISOString() ?? null,
      createdAt: row.createdAt.toISOString(),
    });
  }
  console.log(`  indexed:   ${seededRows.length} rows in Elasticsearch`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
