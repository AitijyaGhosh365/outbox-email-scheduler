/**
 * Load / throughput check.
 *
 *   npm run load-test -- --count=1000 --delay=2000 --limit=200
 *
 * Signs in with the dev-login endpoint, schedules `count` emails for ~now and
 * then watches the queue until everything is sent. Use it to demonstrate the
 * rate limiter deferring the overflow into the next hour window and to prove
 * the 1000+ emails scenario from the brief.
 */
const BASE = process.env.API_URL ?? 'http://localhost:4000';

const arg = (name: string, fallback: string): string => {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.split('=')[1] : fallback;
};

const COUNT = Number(arg('count', '1000'));
const DELAY = Number(arg('delay', '2000'));
const LIMIT = Number(arg('limit', '200'));
const START_IN_SEC = Number(arg('startIn', '5'));

let cookie = '';

async function api(path: string, init: RequestInit = {}) {
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(cookie ? { Cookie: cookie } : {}),
      ...(init.headers ?? {}),
    },
  });
  const setCookie = res.headers.get('set-cookie');
  if (setCookie) cookie = setCookie.split(';')[0];
  const text = await res.text();
  try {
    return { status: res.status, body: JSON.parse(text) };
  } catch {
    return { status: res.status, body: text };
  }
}

async function main() {
  console.log(`→ signing in at ${BASE}`);
  const login = await api('/api/auth/dev-login', {
    method: 'POST',
    body: JSON.stringify({ email: 'oliver.brown@domain.io', name: 'Oliver Brown' }),
  });
  if (login.status !== 200) {
    console.error('dev-login failed. Set ENABLE_DEV_LOGIN=true in .env', login);
    process.exit(1);
  }

  const recipients = Array.from({ length: COUNT }, (_, i) => ({
    email: `lead${String(i + 1).padStart(4, '0')}@loadtest.local`,
    name: `Lead ${i + 1}`,
  }));

  const startAt = new Date(Date.now() + START_IN_SEC * 1000);

  console.log(
    `→ scheduling ${COUNT} emails, first at ${startAt.toISOString()}, delay ${DELAY}ms, limit ${LIMIT}/h`,
  );
  const t0 = Date.now();
  const created = await api('/api/batches', {
    method: 'POST',
    body: JSON.stringify({
      subject: 'Load test',
      html: '<p>This is a load-test email.</p>',
      startAt,
      delayMs: DELAY,
      hourlyLimit: LIMIT,
      recipients,
    }),
  });
  console.log(`  accepted in ${Date.now() - t0}ms`, created.status, created.body?.scheduledCount);

  let lastPrint = 0;
  const started = Date.now();
  for (;;) {
    await new Promise((r) => setTimeout(r, 5000));
    const stats = await api('/api/queue/stats');
    const counts = stats.body?.counts ?? {};
    const sent = (counts.completed ?? 0) + (counts.failed ?? 0);

    if (Date.now() - lastPrint > 5000) {
      lastPrint = Date.now();
      const elapsed = Math.round((Date.now() - started) / 1000);
      console.log(
        `  t+${elapsed}s  active=${counts.active ?? 0} delayed=${counts.delayed ?? 0} ` +
          `waiting=${counts.waiting ?? 0} done=${sent}`,
      );
    }

    if (sent >= COUNT) {
      console.log(`\n✅ finished all ${COUNT} jobs in ${Math.round((Date.now() - started) / 1000)}s`);
      break;
    }
    if (Date.now() - started > 30 * 60_000) {
      console.log('\n⏱  stopping after 30 minutes');
      break;
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
