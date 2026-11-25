# Outbox — Full-stack Email Job Scheduler

A production-shaped slice of ReachInbox: schedule cold-email campaigns through an API + dashboard, let **BullMQ delayed jobs** (no cron) drive delivery through **Ethereal SMTP**, throttle per sender with a **Redis-backed hourly limiter**, index everything in **Elasticsearch**, and warn the user on **Slack** the moment a sender hits their hourly cap.

## 🎬 Demo video

**https://youtu.be/7YWSrDlJJY4** (5 minutes)

Watch the full loop on camera: Google login → compose a CSV-driven campaign → emails flip
Scheduled → Sent and open in Ethereal → hourly limit defers the overflow → live Slack alert →
**kill the worker, emails survive and flush on restart** → Bull Board live queue.

## Architecture at a glance

**The send pipeline, step by step:** the API writes the batch + one row per lead to Postgres,
then registers every lead as a **BullMQ delayed job** (`jobId = em_<rowId>`, delay = scheduledAt − now)
in Redis. When the delay elapses, the worker claims the row atomically
(`SCHEDULED → SENDING`, one winner), checks the Redis hourly counter (atomic Lua), sends through
Ethereal, marks it `SENT` with a preview link, and indexes it into Elasticsearch. If the hourly cap
is hit, the job is `moveToDelayed`'d into the next hour window — order preserved, never dropped —
and Slack is notified once per sender per hour. No cron anywhere: the only timers are BullMQ's
delayed-set and a repair sweep that re-attaches *lost* jobs.

```
┌─────────────┐   POST /api/batches   ┌──────────────┐   addBulk(delay)   ┌───────────┐
│  React SPA  │ ────────────────────► │ Express API  │ ─────────────────► │  Redis    │
│ (Vite/TS)   │ ◄──────────────────── │ (TypeScript) │                    │ (BullMQ)  │
└─────────────┘   GET /api/emails     └──────┬───────┘                    └─────┬─────┘
                                             │ Prisma                           │ delayed jobs
                                             ▼                                  ▼
                                      ┌──────────────┐                   ┌─────────────┐
                                      │  PostgreSQL  │ ◄──── claim ───── │   Worker    │
                                      │ batches/rows │                   │ (BullMQ)    │
                                      └──────────────┘                   └──────┬──────┘
                                             │                                  │ SMTP
                                      ┌──────▼───────┐                   ┌──────▼──────┐
                                      │Elasticsearch │                   │  Ethereal   │
                                      │  (search)    │                   │  (fake SMTP)│
                                      └──────────────┘                   └─────────────┘
                                                                                │
                                                             rate-limit hit ────┴──► Slack
```

---

## 1. Stack

| Layer | Choice |
|---|---|
| Backend | Node 20+, Express 4, TypeScript (ESM) |
| Queue | BullMQ 5 + Redis 7 |
| DB | PostgreSQL 16 + Prisma 5 |
| Search | Elasticsearch 8.15 (`@elastic/elasticsearch`) |
| Mail | Nodemailer → Ethereal Email (auto-created test account) |
| Auth | Google OAuth 2.0 (id_token verification) + httpOnly JWT session cookie |
| Slack | Slack OAuth v2 → encrypted bot token / incoming webhook |
| Frontend | Vite + React 18 + TypeScript + Tailwind + TanStack Query |
| Queue UI | Bull Board at `/admin/queues` |
| Infra | docker-compose (postgres, redis, elasticsearch) |

---

## 2. Quick start

**Prerequisites:** Node 20+, Docker Desktop, npm.

```bash
# 0. env
cp .env.example .env          # then edit the values you care about

# 1. infrastructure (Postgres + Redis + Elasticsearch)
docker compose up -d

# 2. backend deps + schema
cd backend
npm install
npm run prisma:generate
npm run prisma:migrate        # creates the tables
npm run seed                  # optional demo user + sample rows

# To seed your real Google account instead of the fixture:
#   set SEED_EMAIL=you@gmail.com in .env, then npm run seed

# 3. two terminals
npm run dev                   # API      → http://localhost:4000
npm run dev:worker            # BullMQ worker (separate process on purpose)

# 4. frontend (third terminal)
cd ../frontend
npm install
npm run dev                   # → http://localhost:5173
```

Open <http://localhost:5173>, click **Login with Google** (or, while `ENABLE_DEV_LOGIN=true`, just hit **Login**).

Useful URLs:

| URL | What |
|---|---|
| `http://localhost:4000/api/health` | API + queue + ES health |
| `http://localhost:4000/admin/queues` | live BullMQ dashboard |
| `http://localhost:4000/api/queue/stats` | machine-readable queue counts |

### Running without Docker

Point `DATABASE_URL`, `REDIS_HOST/PORT` and `ELASTICSEARCH_NODE` at your own services.
Elasticsearch is optional at runtime — search falls back to Postgres `ILIKE` and
the API logs a warning instead of crashing.

---

## 3. Environment variables

Everything sensitive lives in `.env` (gitignored). `.env.example` is the template.
Only the frontend's `VITE_API_URL` ever reaches the browser.

| Variable | Purpose | Default |
|---|---|---|
| `DATABASE_URL` | Postgres connection string | — |
| `REDIS_HOST` / `REDIS_PORT` / `REDIS_PASSWORD` | BullMQ + rate limit store | `127.0.0.1:6379` |
| `JWT_SECRET` | signs session cookie + OAuth state | — |
| `ENCRYPTION_KEY` | AES-256-GCM key for Slack tokens at rest | derived |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` / `GOOGLE_CALLBACK_URL` | real Google login | — |
| `SLACK_CLIENT_ID` / `SLACK_CLIENT_SECRET` / `SLACK_REDIRECT_URI` / `SLACK_SCOPES` | Slack OAuth v2 | — |
| `SLACK_BOT_TOKEN` / `SLACK_WEBHOOK_URL` / `SLACK_DEFAULT_CHANNEL` | demo fallback if you don't want to finish the Slack app | — |
| `ETHEREAL_USER` / `ETHEREAL_PASS` | pin a specific Ethereal inbox | auto-created |
| `WORKER_CONCURRENCY` | parallel jobs per worker | `5` |
| `MIN_DELAY_BETWEEN_EMAILS_MS` | **minimum gap between any two sends** (queue limiter) | `2000` |
| `MAX_EMAILS_PER_HOUR` | **hard ceiling** of emails per hour | `200` |
| `RATE_LIMIT_SCOPE` | `sender` (per sender) or `global` | `sender` |
| `MAX_LEADS_PER_BATCH` | upload guard | `5000` |
| `ELASTICSEARCH_NODE` / `ELASTICSEARCH_INDEX` | search cluster + index name | `127.0.0.1:9200` / `emails` |
| `SEED_EMAIL` / `SEED_NAME` | account the demo seed creates (optional) | `oliver.brown@domain.io` |
| `ENABLE_DEV_LOGIN` | dev-only email login (never in production) | `false` |

> **Safety notes**
> * No secret is committed: `.env`/`.env.*` are gitignored, `.env.example` ships placeholders.
> * The logger redacts known secrets, `xox*-` tokens, `password=` and `*token*` JSON fields.
> * Slack bot tokens are **encrypted with AES-256-GCM** before they hit Postgres.
> * Ethereal is a sandbox SMTP — a misconfigured demo cannot email real people.
> * `ENABLE_DEV_LOGIN` is hard-disabled when `NODE_ENV=production`.

---

## 4. Google OAuth setup

1. <https://console.cloud.google.com/apis/credentials> → **Create credentials → OAuth client ID → Web application**.
2. Authorised redirect URI: `http://localhost:4000/api/auth/google/callback`
3. Put the client id/secret in `.env` (`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`).
4. Restart the API. The login screen's Google button now performs a real OAuth round-trip;
   the backend verifies the `id_token`, upserts the user, creates a default sender from the
   Google address, and issues an httpOnly session cookie.

Users see their **name, email and avatar** in the sidebar (from the Google profile) and can log out.

## 5. Slack setup (rate-limit notifications)

1. <https://api.slack.com/apps> → **Create New App → From scratch** (or paste the manifest below).
2. **OAuth & Permissions** → Bot Token Scopes: `chat:write`, **`incoming-webhook`**
   (the webhook is what gives us a channel without any channel-picker UI).
   Add Redirect URL: `http://localhost:4000/api/slack/oauth/callback`.
3. Put `SLACK_CLIENT_ID` / `SLACK_CLIENT_SECRET` in `.env`, restart the API.
4. In the dashboard sidebar click **Connect Slack** → approve → Slack asks
   *"Where should Outbox Rate Alerts post?"* → pick a channel → you return connected.
5. Hit the limit, and the worker posts one message per sender per hour window.
   `Send test message` in the sidebar sends the same payload on demand for verification.

Manifest shortcut (Create New App → Paste a manifest):

```yaml
display_information:
  name: Outbox Rate Alerts
  description: Notifies when a sender hits the hourly email limit
features:
  bot_user:
    display_name: outbox-alerts
    always_online: false
oauth_config:
  redirect_urls:
    - http://localhost:4000/api/slack/oauth/callback
  scopes:
    bot:
      - chat:write
      - incoming-webhook
settings:
  org_deploy_enabled: false
  socket_mode_enabled: false
  token_rotation_enabled: false
```

If Slack is **not** connected, hitting the limit is a silent no-op (no crash, no log spam).
If you connect later, notifications start working with no redeploy — the worker reads the
integration row on every hit. There is also an env-only fallback path
(`SLACK_BOT_TOKEN` + `SLACK_DEFAULT_CHANNEL`, or `SLACK_WEBHOOK_URL`) for demoing
without completing the OAuth app — it activates automatically when no integration row exists.

---

## 6. How scheduling works (no cron, anywhere)

```ts
// services/scheduler.ts
await emailQueue.addBulk(
  emails.map((e) => ({
    name: 'send-email',
    data: { emailId: e.id, ... },
    opts: { jobId: `em_${e.id}`, delay: e.scheduledAt.getTime() - Date.now() },
  })),
);
```

* One BullMQ queue (`email-send`). Every lead becomes a **delayed job** whose `delay`
  is `scheduledAt - now`. BullMQ stores delayed jobs in a Redis ZSET and promotes them
  when the timestamp arrives — that **is** the scheduler.
* No `crontab`, no `node-cron`, no `agenda`, no `setInterval`-based scheduler. The only
  timer in the process is a **repair sweep** (see below) that re-attaches *lost* jobs; it
  never decides when an email is sent.
* `jobId = em_<emailId>` makes enqueueing idempotent: adding the same row twice is a no-op.

### Delay between emails
`new Worker(..., { limiter: { max: 1, duration: MIN_DELAY_BETWEEN_EMAILS_MS } })`.
The limiter is enforced by Redis at the queue level, so the throttle holds with
`WORKER_CONCURRENCY=10` and with **multiple worker processes**.

### Concurrency
`WORKER_CONCURRENCY` (default 5) — jobs run in parallel, each one claims its DB row
atomically first, so parallel execution is safe.

---

## 7. Restart persistence & idempotency

| Risk | Mitigation |
|---|---|
| Server restarts, future emails lost | Delayed jobs live in Redis, not memory. On boot the worker simply resumes; BullMQ promotes everything whose time has arrived. Verified: stop the worker, let two emails go past due, start it again → both send immediately, in order. |
| API crashed between DB commit and `addBulk` | `recoverOrphanedJobs()` runs on boot and every 60 s: it looks at `SCHEDULED` rows due within 30 min and re-adds any whose Redis job is missing. |
| Queue job deleted / Redis flushed | Same repair sweep re-attaches it at the original `scheduledAt`. |
| Worker died mid-send (row stuck in `SENDING`) | Rows older than 10 min are released back to `SCHEDULED` so the queue can retry. |
| Same email sent twice | Three layers: (1) deterministic `jobId`, (2) `ScheduledEmail.idempotencyKey` = `batchId:email` with a DB `UNIQUE` constraint, (3) worker flips `SCHEDULED → SENDING` with `updateMany({ where: { id, status: 'SCHEDULED' } })` — if another attempt already took it, `count === 0` and the job exits. Plus a stable `Message-ID` header so receivers can dedupe retries. |
| Retried job double-sends | A retry only re-enters the send path if the claim succeeds; `SENT` rows short-circuit immediately. |

**Accepted trade-off:** the only duplicate window is a crash *during* the SMTP call itself,
between `sendMail()` returning and the DB update. Closing that fully requires an
outbox/transactional-messaging dance with the SMTP provider. Documented, not hidden.

---

## 8. Rate limiting (the interesting part)

Chosen model: **per-sender fixed hourly window**, atomic Lua counter in Redis.

```lua
local used = tonumber(redis.call('GET', key) or '0')
if used >= limit then return {0, used, redis.call('TTL', key)} end
used = redis.call('INCR', key)
if used == 1 then redis.call('EXPIRE', key, ttl) end
return {1, used, redis.call('TTL', key)}
```

* Key: `rl:sender:<senderId>:<hourBucket>` (or `rl:global:<hourBucket>` when `RATE_LIMIT_SCOPE=global`).
* `INCR` + cap check in one script ⇒ **no overshoot**, even with many concurrent workers.
  Counters live in Redis ⇒ correct across processes/instances. No in-memory counting.
* Effective limit = `min(batch hourly limit, sender override, MAX_EMAILS_PER_HOUR)`.
  The env value is a hard ceiling; per-batch/per-sender values can only tighten it.

**When the limit is hit**, the job is *not* failed or dropped:

```ts
await job.moveToDelayed(nextHourStart + Math.min(ordinal * MIN_DELAY, 55 * 60_000), token);
throw new DelayedError();   // "rescheduled", not "failed"
```

* The email row's `scheduledAt` is updated to the new slot and `error` explains why, so the
  **dashboard shows the truth** — nothing silently disappears.
* Order is preserved as far as possible: within a batch, lead *i* is placed at
  `nextHour + i * MIN_DELAY`, so the original sequence is kept intact (capped so nothing
  slips a further hour out).
* One Slack notification per `(sender, hour window)` via `SET NX EX 7200` — a burst of
  1000 blocked jobs produces exactly one message.

### Behaviour under load (1000+ emails at the same timestamp)

Scheduling 1000 leads = 1000 `createMany` rows + 5 `addBulk` calls (chunks of 200). No
per-email HTTP calls, so the API responds quickly. **Measured on this machine**: a
1000-lead batch is accepted in **~0.8 s** (`POST /api/batches → 201`), including the
transactional insert and enqueue of all 1000 delayed jobs.

At send time the queue limiter admits **1 job per 2 s**; with a 200/h cap only the first
200 go out this window and the remaining 800 are re-delayed into the next window (and the
next, and the next) — at 1 per 2 s the pipe is the real bottleneck, so overflow is spread
across windows automatically rather than dumped. Measured with `hourlyLimit: 2` and 5
leads: the 3 overflow jobs were moved to `nextHour + 0/2/4 s` — order preserved, zero drops.

```bash
cd backend
npm run load-test -- --count=1000 --delay=2000 --limit=200
```

---

## 9. Search (Elasticsearch)

* Index `emails`, created on boot with an explicit mapping (`toEmail` as text+keyword,
  `subject`/`body` analyzed, `status` keyword, dates as `date`).
* Every scheduled email is indexed when the batch is created and re-indexed when it is sent.
* `GET /api/emails?q=…` queries ES (`multi_match` phrase-prefix on subject/to/body with
  boosts) and hydrates the hits from Postgres.
* ES down? The endpoint transparently falls back to Postgres `ILIKE` and reports
  `"source": "postgres-fallback"`.

---

## 10. API

| Method | Path | Notes |
|---|---|---|
| GET | `/api/health` | queue + ES status |
| GET | `/api/auth/config` | which login methods are configured |
| GET | `/api/auth/google` → `/api/auth/google/callback` | real OAuth flow |
| GET | `/api/auth/me` | user, senders, counts, quota, Slack status, defaults |
| POST | `/api/auth/logout` | clears cookie |
| POST | `/api/auth/dev-login` | dev only (`ENABLE_DEV_LOGIN=true`) |
| GET/POST | `/api/senders` | multiple senders per user |
| PATCH/DELETE | `/api/senders/:id` | name, hourly override, default flag |
| POST | `/api/batches` | `{ subject, html, startAt, delayMs, hourlyLimit, recipients[] }` |
| GET | `/api/batches` | recent batches |
| GET | `/api/batches/quota` | current window usage per sender |
| GET | `/api/emails?tab=scheduled\|sent&q=&page=` | list + search |
| GET | `/api/emails/:id` | detail incl. body |
| PATCH | `/api/emails/:id/star` | toggle the star flag |
| POST | `/api/emails/:id/cancel` | removes the delayed job |
| POST | `/api/emails/:id/retry` | re-queues a failed email |
| DELETE | `/api/emails/:id` | hard-deletes a sent/failed email (+ ES doc) |
| GET | `/api/slack/status` / `connect` / `oauth/callback` / `disconnect` / `test` | Slack |

Errors are uniform: `{ "error": { "code", "message", "details?" } }`.

---

## 11. Frontend

Matches the provided Figma frames:

* **Login** — Google button (real OAuth), design-matching email/password card.
* **Dashboard shell** — `ONE` wordmark, user chip (avatar/name/email), pill *Compose*,
  `CORE` nav with counts, search bar with filter/refresh, star-per-row list.
* **Scheduled / Sent** — orange clock chip for scheduled, `Sent · 9:41 AM` / `Failed` for
  sent, subject + preview, working **star toggle** (persisted + optimistic), hover actions
  (cancel / retry / delete), loading skeletons, dedicated empty states, pagination footer,
  Elasticsearch badge when a query was served by ES.
* **Search & filter** — debounced search; the filter button opens a per-sender filter
  (the API already filters by `senderId`).
* **Compose** — From selector with a **Manage senders** modal (add / remove / set default /
  per-sender hourly cap), To chips with `+N` overflow plus an always-visible add-recipient
  input, **Upload List** (`CSV`/`TXT`, client-parsed, shows how many addresses were detected
  and how many duplicates/invalid lines were skipped), subject, *Delay between 2 emails* +
  *Hourly Limit*, rich-text editor with toolbar (inline images become data-URLs — nothing
  is uploaded server-side), **Send Later** popover with date-time picker and the four quick
  options from the design.
* **Email detail** — reading pane with sender block, rendered HTML, batch metadata and an
  “Open in Ethereal” link for the actual delivered message.

Shared `Button`, `IconButton`, `Avatar`, `EmptyState`, `ListSkeleton` components; all API
payloads typed in `src/lib/types.ts`; TanStack Query for caching/loading states; toasts for
every failure path.

---

## 12. Feature → requirement map

**Backend**
- ✅ Accept scheduling requests via API — `POST /api/batches`
- ✅ Persist to Postgres — Prisma (`EmailBatch`, `ScheduledEmail`)
- ✅ BullMQ delayed jobs, **no cron** — §6
- ✅ Multiple senders via Ethereal SMTP — `Sender` table + From selector
- ✅ Elasticsearch indexing + search — §9 (Postgres `ILIKE` fallback when ES is down)
- ✅ Live BullMQ dashboard — `/admin/queues` (Bull Board)
- ✅ Restart persistence, no duplicate sends — §7
- ✅ Configurable worker concurrency — `WORKER_CONCURRENCY`
- ✅ Minimum delay between sends — queue limiter (`MIN_DELAY_BETWEEN_EMAILS_MS`, default 2 s)
- ✅ Emails/hour limit, configurable, Redis-backed, multi-worker safe — §8
- ✅ Overflow delayed into the next window, order preserved, never dropped
- ✅ Slack OAuth + live notification on limit hit, with disconnect/reconnect handling
- ✅ Slack notifications deduped — one per sender per hour (`SET NX`), env fallbacks
- ✅ 1000+ email behaviour defined and **measured** — §8 (~0.8 s to accept a 1000-lead batch)
- ✅ Idempotency — §7
- ✅ Star, cancel, retry, delete endpoints — `PATCH/POST/DELETE /api/emails/:id`
- ✅ Startup + periodic repair sweep re-attaches orphaned delayed jobs

**Frontend**
- ✅ Real Google OAuth, redirect to dashboard, name/email/avatar + logout
- ✅ Scheduled / Sent tabs, compose entry point
- ✅ Compose: subject, rich-text body (toolbar + inline images), CSV upload with detected-count,
  recipient chips + `+N` overflow, manual add-recipient input, start time (Send Later popover),
  delay, hourly limit
- ✅ Scheduled table: email, subject, scheduled time, status (orange clock chip)
- ✅ Sent table: email, subject, sent time, status (sent/failed)
- ✅ Star toggle (persisted, optimistic), per-sender filter popover, sender management modal
  (add/remove/set default/hourly cap), cancel/retry/delete hover actions
- ✅ Search with debounce + Elasticsearch badge; email reading pane with “Open in Ethereal”
- ✅ Loading states, empty states, error toasts, reusable components, typed APIs
- ✅ Responsive: sidebar drawer + stacked compose rows below 1024 px

---

## 13. Project layout

```
.
├─ docker-compose.yml          postgres + redis + elasticsearch
├─ .env.example                every variable, placeholders only
├─ backend/
│  ├─ prisma/schema.prisma     User, Sender, EmailBatch, ScheduledEmail, SlackIntegration
│  ├─ prisma/seed.ts           demo user + sample rows
│  ├─ scripts/load-test.ts     1000-email throughput/rate-limit harness
│  ├─ scripts/reindex.ts       backfill every row into Elasticsearch
│  └─ src/
│     ├─ index.ts              API entrypoint (+ startup recovery)
│     ├─ worker.ts             BullMQ worker (claim → limit → send → index)
│     ├─ app.ts                middleware, routers, Bull Board
│     ├─ config/env.ts         zod-validated env
│     ├─ lib/                  prisma, redis, mailer, elastic, crypto, logger
│     ├─ middleware/           auth (JWT cookie), error mapping
│     ├─ queue/emailQueue.ts   queue, limiter, deterministic job ids
│     ├─ routes/               auth, senders, batches, emails, slack
│     └─ services/             scheduler, rateLimit (Lua), slack
└─ frontend/
   └─ src/
      ├─ components/           Sidebar, SearchHeader, EmailRow, SendersModal, ui primitives
      ├─ pages/                Login, Emails, Compose, EmailDetail
      └─ lib/                  api client, types, parsers/formatting
```

---

## 14. Demo script (≤5 min)

1. **Login** with Google → land on the dashboard, point at name/email/avatar.
2. **Compose** → paste 5 leads or upload `leads.csv` → “5 email addresses detected”.
3. Pick **Send Later → Tomorrow, 10:00 AM** → the pill flips to *Send Later*.
4. Or set the start time a minute out, `Delay = 2000`, `Hourly Limit = 3`, **Send**.
5. Show **Scheduled** rows with orange chips → watch them move to **Sent** with Ethereal
   preview links.
6. **Restart**: stop the worker (`Ctrl-C`), schedule two emails 45 s out, let them go past
   due → still `SCHEDULED`, queue shows `delayed: 2` → restart the worker → both send
   immediately, in order.
7. **Rate limit**: `npm run load-test -- --count=50 --limit=5` → `delayed` climbs, the
   overflow rolls into the next hour window, and (if connected) Slack receives one message.
8. Open `/admin/queues` for live queue state.

---

## 15. Assumptions & trade-offs

* **Fixed hour window** (not sliding/token bucket): trivial to reason about, matches
  provider quotas, resets predictably. A sliding window would smooth bursts better.
* **One queue**, not one per sender: the delay limiter is global; per-sender fairness comes
  from the Redis counter. A `Queue`-per-sender would isolate noisy neighbours but complicate
  the dashboard and the limiter.
* **Per-batch hourly limit is enforced through the sender's counter** — so two batches from
  the same sender share one budget (the stricter limit wins). That is the provider-accurate
  model.
* **Attachments** — images pasted into the compose editor are embedded as data-URLs in the
  email body; nothing is uploaded to or stored by the server. Bodies are stored as HTML,
  not sanitised on write (they are authored in-app, and rendered back only to the author).
  A multi-tenant deployment would sanitise on save.
* **Recovery sweep** is an in-process interval, only ever re-attaching existing BullMQ
  delayed jobs — deliberately *not* a scheduler.
* Frontend polls the list every 15 s instead of using websockets; enough for a demo, and
  Bull Board covers real-time queue observability.
