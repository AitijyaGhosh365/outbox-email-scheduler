/**
 * One-off / maintenance: re-index every email row into Elasticsearch.
 * Idempotent — safe to run whenever the index is recreated or seed data was
 * inserted before indexing existed.
 *
 *   npm run reindex
 */
import { prisma } from '../src/lib/prisma.js';
import { indexEmail } from '../src/lib/elastic.js';

const rows = await prisma.scheduledEmail.findMany({ include: { sender: true } });

console.log(`reindexing ${rows.length} emails…`);

let done = 0;
for (const row of rows) {
  await indexEmail({
    emailId: row.id,
    userId: row.userId,
    batchId: row.batchId,
    senderId: row.senderId,
    senderEmail: row.sender.email,
    toEmail: row.toEmail,
    toName: row.toName,
    subject: row.subject,
    body: row.body,
    status: row.status,
    scheduledAt: row.scheduledAt.toISOString(),
    sentAt: row.sentAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  });
  done += 1;
}

console.log(`done — indexed ${done} rows`);
await prisma.$disconnect();
