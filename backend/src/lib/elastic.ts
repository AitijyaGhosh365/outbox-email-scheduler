import { Client } from '@elastic/elasticsearch';
import { env } from '../config/env.js';
import { createLogger } from './logger.js';

const log = createLogger('elastic');

export const es = new Client({ node: env.ELASTICSEARCH_NODE });

export const INDEX = env.ELASTICSEARCH_INDEX;

const MAPPINGS = {
  mappings: {
    properties: {
      userId: { type: 'keyword' },
      batchId: { type: 'keyword' },
      senderId: { type: 'keyword' },
      senderEmail: { type: 'keyword' },
      toEmail: {
        type: 'text',
        fields: { keyword: { type: 'keyword', ignore_above: 256 } },
      },
      toName: { type: 'text' },
      subject: { type: 'text' },
      body: { type: 'text' },
      status: { type: 'keyword' },
      scheduledAt: { type: 'date' },
      sentAt: { type: 'date' },
      createdAt: { type: 'date' },
    },
  },
  settings: {
    number_of_shards: 1,
    number_of_replicas: 0,
  },
} as const;

let available = true;
let lastProbe = 0;

/** Elastic is treated as an optional dependency: the app never crashes without it. */
export async function elasticAvailable(): Promise<boolean> {
  const now = Date.now();
  if (!available && now - lastProbe < 15_000) return false;
  lastProbe = now;
  try {
    await es.cluster.health({ timeout: '2s' });
    available = true;
    return true;
  } catch {
    if (available) log.warn('Elasticsearch unreachable — search will fall back to Postgres');
    available = false;
    return false;
  }
}

export async function ensureIndex(): Promise<void> {
  try {
    // @elastic/elasticsearch v8 resolves to a plain boolean
    const exists = await es.indices.exists({ index: INDEX });
    if (!exists) {
      await es.indices.create({ index: INDEX, ...MAPPINGS } as any);
      log.info(`created index "${INDEX}"`);
    }
  } catch (err) {
    available = false;
    log.warn('could not ensure index', (err as Error).message);
  }
}

export interface EmailDoc {
  emailId: string;
  userId: string;
  batchId: string;
  senderId: string;
  senderEmail: string;
  toEmail: string;
  toName?: string | null;
  subject: string;
  body: string;
  status: string;
  scheduledAt: string;
  sentAt?: string | null;
  createdAt: string;
}

export async function indexEmail(doc: EmailDoc): Promise<void> {
  if (!(await elasticAvailable())) return;
  try {
    await es.index({
      index: INDEX,
      id: doc.emailId,
      document: { ...doc, body: stripHtml(doc.body).slice(0, 20_000) },
      refresh: false,
    });
  } catch (err) {
    log.warn(`index failed for ${doc.emailId}`, (err as Error).message);
  }
}

export async function deleteEmailDoc(emailId: string): Promise<void> {
  if (!(await elasticAvailable())) return;
  try {
    await es.delete({ index: INDEX, id: emailId, refresh: false });
  } catch {
    /* not found is fine */
  }
}

export async function searchEmailIds(params: {
  q: string;
  userId: string;
  statuses?: string[];
  from?: number;
  size?: number;
}): Promise<{ ids: string[]; total: number } | null> {
  if (!params.q.trim()) return null;
  if (!(await elasticAvailable())) return null;

  try {
    const filter: any[] = [{ term: { userId: params.userId } }];
    if (params.statuses && params.statuses.length > 0) {
      filter.push({ terms: { status: params.statuses } });
    }

    const res = await es.search({
      index: INDEX,
      from: params.from ?? 0,
      size: params.size ?? 100,
      query: {
        bool: {
          filter,
          should: [
            { match_phrase_prefix: { subject: { query: params.q, boost: 3 } } },
            { match_phrase_prefix: { toEmail: { query: params.q, boost: 3 } } },
            { match_phrase_prefix: { toName: { query: params.q, boost: 2 } } },
            { match_phrase_prefix: { body: { query: params.q } } },
          ],
          minimum_should_match: 1,
        },
      },
      sort: [{ scheduledAt: { order: 'desc' } }],
    });

    const total = typeof res.hits.total === 'number' ? res.hits.total : (res.hits.total?.value ?? 0);
    return { ids: res.hits.hits.map((h) => h._id as string), total };
  } catch (err) {
    log.warn('search failed', (err as Error).message);
    return null;
  }
}

export function stripHtml(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6])>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
