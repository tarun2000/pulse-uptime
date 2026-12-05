# Pulse architecture

This document explains how Pulse works and why it's built this way. It's written to be learned from: each section starts with the idea in plain language, then points at the code that implements it.

Contents

1. [The big picture](#1-the-big-picture)
2. [The life of a check](#2-the-life-of-a-check)
3. [Database schema](#3-database-schema)
4. [Why these technologies](#4-why-these-technologies)
5. [Hard problems and how they're solved](#5-hard-problems-and-how-theyre-solved)
6. [What happens when things break](#6-what-happens-when-things-break)
7. [Scaling to 1 million monitors](#7-scaling-to-1-million-monitors)
8. [Known limitations and honest trade-offs](#8-known-limitations-and-honest-trade-offs)

---

## 1. The big picture

An uptime monitor does one thing over and over: on a schedule, request a URL, decide whether the answer is healthy, and tell someone when that changes. Everything else exists to do that reliably, without duplicate work, without false alarms, without double-sending alerts, and without the database growing forever.

```mermaid
flowchart LR
  subgraph Browser
    UI["Next.js dashboard<br/>TanStack Query cache"]
    SP["Public status page<br/>/status/:slug"]
  end

  subgraph API["apps/api (Fastify)"]
    REST["REST routes<br/>auth, monitors, incidents,<br/>alert channels, status pages"]
    WS["Socket.IO<br/>rooms: user:&lt;id&gt;"]
  end

  subgraph Worker["apps/worker (N replicas)"]
    SCH["Scheduler<br/>claims due monitors"]
    CHK["Check workers<br/>HTTP + TLS"]
    ALW["Alert workers<br/>email / Telegram / webhook"]
    MNT["Maintenance<br/>rollups, retention, outbox sweep"]
  end

  PG[("PostgreSQL<br/>monitors, check_results,<br/>hourly_stats, incidents,<br/>alert_deliveries")]
  RD[("Redis<br/>BullMQ queues, pub/sub,<br/>rate limits, cache")]
  EXT["Monitored websites"]
  MAIL["Resend / Mailpit<br/>Telegram, webhooks"]

  UI -- "HTTPS + cookies" --> REST
  UI <-- "WebSocket" --> WS
  SP -- "SSR fetch" --> REST
  REST --> PG
  REST --> RD
  SCH -- "SELECT ... FOR UPDATE SKIP LOCKED" --> PG
  SCH -- "enqueue check jobs" --> RD
  RD -- "check jobs" --> CHK
  CHK --> EXT
  CHK -- "result + state + incident + outbox (1 transaction)" --> PG
  CHK -- "enqueue alert jobs" --> RD
  CHK -- "PUBLISH pulse:events" --> RD
  RD -- "SUBSCRIBE" --> WS
  RD -- "alert jobs" --> ALW
  ALW --> MAIL
  ALW --> PG
  MNT --> PG
```

### Components

| Component | Where | Role |
| --- | --- | --- |
| **Web** | `apps/web` | Next.js App Router. The dashboard is client-rendered with TanStack Query as the state layer. The public status page is server-rendered so it loads fast and needs no JavaScript to be readable. |
| **API** | `apps/api` | Fastify REST API. Owns authentication, validation (Zod) and every read and write the UI makes. Hosts Socket.IO and relays realtime events from Redis to browsers. Stateless, so you can run several. |
| **Worker** | `apps/worker` | Background process with four roles (all on by default, split with `WORKER_ROLES`): **scheduler** decides which monitors are due; **checks** performs HTTP requests and applies results; **alerts** sends notifications; **maintenance** runs rollups, retention and the outbox sweeper. Run as many as you like. |
| **PostgreSQL** | `packages/db` | Source of truth: users, monitors, raw check results, hourly rollups, incidents, alert deliveries, status pages. |
| **Redis** | | Four jobs: BullMQ queues, pub/sub for realtime events, the rate-limit counters, and the public status page cache. |
| **Shared** | `packages/shared` | Code both sides must agree on: Zod schemas (the API and the forms use the same ones), the UP/DOWN state machine, SSRF IP rules, event and DTO types. |
| **Mailpit** | compose | Fake SMTP server with a web UI, so development alerts are visible but never leave your machine. |
| **Flaky** | `apps/flaky` | 80-line HTTP server that alternates between healthy and broken (503, 500, hanging, connection reset), so you can watch incidents happen. |

The key design decision is the split between **API** and **worker**. The API answers humans and must stay fast. The worker does slow, bursty, failure-prone network I/O. Separating them means a flood of timeouts can't slow down the dashboard, and each side scales on its own.

---

## 2. The life of a check

Follow one check from "it's time" to "the dashboard turned red". File references are clickable.

```mermaid
sequenceDiagram
  autonumber
  participant S as Scheduler
  participant PG as Postgres
  participant Q as Redis (BullMQ)
  participant W as Check worker
  participant Site as Website
  participant A as Alert worker
  participant API as API (Socket.IO)
  participant B as Browser

  S->>PG: claim due monitors (FOR UPDATE SKIP LOCKED), push next_check_at
  S->>Q: add job check_{monitor}_{slot}
  Q->>W: deliver job
  W->>Site: GET / HEAD (fresh connection, deadline, SSRF-guarded DNS)
  Site-->>W: 503 (or timeout, reset, ...)
  W->>PG: BEGIN; lock monitor row; insert check_result;<br/>state machine; open incident; insert alert_deliveries; COMMIT
  W->>Q: add job delivery_{id} (one per channel)
  W->>Q: PUBLISH pulse:events {check.completed, incident.opened}
  Q-->>API: message on pulse:events
  API-->>B: emit to room user:{id}
  B->>B: patch TanStack Query cache, row turns red, toast
  Q->>A: deliver alert job
  A->>PG: claim delivery (PENDING → SENDING, lease)
  A->>A: send email with Idempotency-Key
  A->>PG: mark SENT
```

### Step 1: the scheduler decides what's due

[apps/worker/src/scheduler.ts](../apps/worker/src/scheduler.ts)

Every monitor row has a `next_check_at` timestamp. Once a second, each scheduler runs one SQL statement:

```sql
WITH due AS (
  SELECT id, next_check_at FROM monitors
  WHERE is_paused = false AND next_check_at <= now()
  ORDER BY next_check_at LIMIT 500
  FOR UPDATE SKIP LOCKED
)
UPDATE monitors m SET next_check_at = <slot + interval, or now + interval if we fell behind>
FROM due WHERE m.id = due.id
RETURNING m.id, due.next_check_at AS scheduled_at;
```

Three things are happening here:

- **Claim and advance in one statement.** Selecting due rows and pushing their `next_check_at` forward happen atomically, so the same slot can't be claimed twice.
- **`SKIP LOCKED`.** If two schedulers run at the same moment, the second one *skips* rows the first has locked instead of waiting for them. Each due monitor is claimed by exactly one scheduler. This is why you can run the scheduler in every worker replica with no leader election.
- **No drift, no catch-up storm.** The next slot is `previous slot + interval`, not `now + interval`, so a 60-second monitor stays on a 60-second grid. If the workers were down for an hour, it doesn't fire 60 make-up checks. It skips to `now + interval`.

The scheduler then enqueues one BullMQ job per claimed monitor with `jobId = check_<monitorId>_<slotEpochMs>`. BullMQ refuses a second job with an existing id. That's a second, independent guarantee against duplicates.

> Why not a BullMQ repeatable job per monitor? With 100k monitors that's 100k repeat definitions living in Redis, and editing an interval means deleting and recreating them consistently with the database. Keeping the schedule in Postgres means the database is the only source of truth, and the queue only holds work that's due *now*.

### Step 2: a worker performs the HTTP check

[apps/worker/src/check/http-check.ts](../apps/worker/src/check/http-check.ts), [guarded-lookup.ts](../apps/worker/src/check/guarded-lookup.ts)

`performCheck()` **never throws**: "the site is down" is data, not an exception. It:

1. Creates a **fresh connection pool per check** (undici `Agent`). Reusing keep-alive connections would hide exactly what we want to detect: broken DNS, refused TCP, an expired certificate.
2. Starts one **overall deadline** (AbortController) covering every redirect hop and the body read.
3. Resolves DNS through a **guarded lookup** that rejects private addresses. See [SSRF](#ssrf-server-side-request-forgery).
4. Follows up to 5 redirects **manually**, re-validating each `Location`.
5. Compares the status against the spec (`"200-299, 301"`), optionally searches the first 1 MiB of the body for the keyword, and maps low-level errors to readable reasons (`Timeout after 5000ms`, `DNS lookup failed (ENOTFOUND)`, `TLS error: CERT_HAS_EXPIRED`).

For HTTPS monitors it also reads the TLS certificate at most every 12 hours ([ssl.ts](../apps/worker/src/check/ssl.ts)) and stores the expiry date and issuer.

### Step 3: apply the result in one transaction

[apps/worker/src/check/process-result.ts](../apps/worker/src/check/process-result.ts)

This is the heart of correctness. Everything happens inside one Postgres transaction:

```
BEGIN
  SELECT ... FROM monitors WHERE id = $1 FOR UPDATE   -- lock this monitor's row
  INSERT INTO check_results ...                       -- always record the data point
  (skip state changes if the monitor was paused, or this result is older than the last one)
  next = transition(current, ok)                      -- pure state machine
  if WENT_DOWN:  INSERT incident; INSERT alert_deliveries (one per channel)
  if RECOVERED:  UPDATE incident SET resolved_at;   INSERT alert_deliveries
  UPDATE monitors SET status, consecutive_failures, last_*
COMMIT
```

**Why the row lock?** Imagine two workers finishing two checks for the same monitor at the same instant. Without the lock both read `consecutive_failures = 1`, both compute "that's 2, open an incident", and you get two incidents and two emails. `FOR UPDATE` makes the second transaction wait until the first commits, so it reads `2`. A test proves it: 10 concurrent failures produce exactly one incident ([process-result.test.ts](../apps/worker/test/process-result.test.ts)).

**Why insert alert rows in the same transaction?** This is the [transactional outbox](#3-alert-idempotency-never-double-send) pattern. The incident and the intent to alert either both exist or neither does.

### Step 4: the state machine

[packages/shared/src/state-machine.ts](../packages/shared/src/state-machine.ts)

A pure function, `transition(state, ok) → { next, event }`:

| Current | Check | Next | Event |
| --- | --- | --- | --- |
| UP, 0 failures | fail | UP, 1 failure | none (could be a blip) |
| UP, 1 failure | fail | DOWN, 2 failures | **WENT_DOWN** (open incident) |
| DOWN | fail | DOWN, n+1 | none (already alerted) |
| DOWN | success | UP, 0 | **RECOVERED** (close incident) |
| UP, 1 failure | success | UP, 0 | none (blip absorbed) |
| PENDING | success | UP | none |
| PAUSED | anything | PAUSED | none |

It's pure (no I/O), so it's trivially unit-tested, including the "alternating fail/success never alerts" flapping case.

### Step 5: after commit, enqueue alerts and publish events

[apps/worker/src/check/processor.ts](../apps/worker/src/check/processor.ts)

Only after the transaction commits does the worker do things that can't be rolled back:

- add one BullMQ job per new `alert_deliveries` row (`jobId = delivery_<id>`)
- `PUBLISH` realtime events to the Redis channel `pulse:events`

If the process dies between COMMIT and these calls, nothing is lost: the outbox sweeper re-enqueues deliveries still `PENDING` after a minute, and the dashboard catches up on its next refetch.

### Step 6: the alert worker delivers exactly once

[apps/worker/src/alerts/dispatcher.ts](../apps/worker/src/alerts/dispatcher.ts), [senders/](../apps/worker/src/alerts/senders)

```
claim():  UPDATE alert_deliveries SET status='SENDING', locked_until=now()+60s, attempts=attempts+1
          WHERE id=$1 AND attempts < 5
            AND (status IN ('PENDING','FAILED') OR (status='SENDING' AND locked_until < now()))
          → 0 rows? someone else has it, or it's already SENT. Do nothing.
send():   provider call, passing the delivery's dedupe key as the idempotency key
mark:     SENT (or FAILED + throw, so BullMQ retries with exponential backoff)
```

Email goes to Resend when `RESEND_API_KEY` is set (with its `Idempotency-Key` header); otherwise to SMTP (Mailpit) and the console. Webhooks are HMAC-signed and carry `X-Pulse-Delivery` so receivers can de-duplicate.

### Step 7: realtime to the browser

[apps/api/src/realtime.ts](../apps/api/src/realtime.ts), [apps/web/lib/realtime.tsx](../apps/web/lib/realtime.tsx)

Every API instance subscribes to `pulse:events`. For each event it emits to `user:<userId>`, a Socket.IO room the user's sockets joined after the handshake verified their access-token cookie. Every instance gets every event and emits only to its *own* sockets (`io.local`), so no Socket.IO Redis adapter is needed and nothing is delivered twice.

In the browser, events don't trigger refetches. They **patch the TanStack Query cache** directly (`setQueryData`): the monitor's status, last latency, and a new tick on its heartbeat strip. Every component showing that monitor re-renders. Incident events also show a toast and invalidate the incident lists.

### Step 8: rollups and retention (in the background)

[apps/worker/src/maintenance.ts](../apps/worker/src/maintenance.ts), [packages/db/src/rollup.ts](../packages/db/src/rollup.ts)

Three BullMQ job schedulers (they exist once in Redis no matter how many workers register them, so each tick runs once fleet-wide):

| Job | Every | Does |
| --- | --- | --- |
| `rollup` | 1 min | Recomputes `hourly_stats` for the last ~3 hours from raw checks (`INSERT ... ON CONFLICT DO UPDATE`). Idempotent: an hour is always recomputed from scratch, so late-arriving results are picked up and running it twice is harmless. |
| `retention` | 1 hour | Deletes raw `check_results` older than 7 days in batches of 10,000 (no giant lock, no WAL spike). Also deletes expired refresh tokens. |
| `outbox` | 30 s | Re-enqueues alert deliveries that are `PENDING` for over a minute, or `SENDING` with an expired lease. |

---

## 3. Database schema

[packages/db/prisma/schema.prisma](../packages/db/prisma/schema.prisma), [migration SQL](../packages/db/prisma/migrations/20261205000000_init/migration.sql)

```mermaid
erDiagram
  users ||--o{ monitors : owns
  users ||--o{ refresh_tokens : has
  users ||--o{ alert_channels : has
  users ||--o{ status_pages : owns
  monitors ||--o{ check_results : "raw, 7 days"
  monitors ||--o{ hourly_stats : "rollups, forever"
  monitors ||--o{ incidents : has
  incidents ||--o{ alert_deliveries : triggers
  alert_channels ||--o{ alert_deliveries : "sent via"
  status_pages ||--o{ status_page_monitors : lists
  monitors ||--o{ status_page_monitors : "shown on"

  users {
    text id PK
    text email UK
    text password_hash
  }
  refresh_tokens {
    text id PK
    text token_hash UK
    text family_id
    timestamptz expires_at
    timestamptz revoked_at
    text replaced_by
  }
  monitors {
    text id PK
    text user_id FK
    text url
    int interval_seconds
    text expected_status
    text keyword
    enum status
    int consecutive_failures
    timestamptz next_check_at
    timestamptz ssl_expires_at
  }
  check_results {
    bigint id PK
    text monitor_id FK
    timestamptz checked_at
    bool ok
    int status_code
    int response_time_ms
    text error
  }
  hourly_stats {
    text monitor_id PK
    timestamptz hour PK
    int total_checks
    int up_checks
    float avg_response_ms
    float p95_response_ms
  }
  incidents {
    text id PK
    text monitor_id FK
    text cause
    timestamptz started_at
    timestamptz resolved_at
  }
  alert_channels {
    text id PK
    text user_id FK
    enum type
    jsonb config
    bool enabled
  }
  alert_deliveries {
    text id PK
    text dedupe_key UK
    text channel_id FK
    text incident_id FK
    enum status
    int attempts
    timestamptz locked_until
  }
  status_pages {
    text id PK
    text slug UK
    text user_id FK
  }
  status_page_monitors {
    text status_page_id PK
    text monitor_id PK
    int position
  }
```

### Tables and why they exist

| Table | Why |
| --- | --- |
| `users` | Accounts. `email` is unique. Passwords are bcrypt hashes (cost 12). |
| `refresh_tokens` | Long-lived sessions. Only a SHA-256 **hash** is stored, so a database leak doesn't leak sessions. `family_id` groups a chain of rotations so a replayed token can revoke the whole chain. |
| `monitors` | Configuration plus **current state** (`status`, `consecutive_failures`, `last_*`). Denormalising "last check" onto the monitor makes the dashboard list a single cheap query instead of "latest row per monitor" over millions of results. |
| `check_results` | One row per check. By far the biggest table, so it's append-only, `BIGINT` id, short retention. |
| `hourly_stats` | Pre-aggregated hourly numbers. A 30-day chart reads 720 rows instead of 86,400. Kept forever: about 8,760 rows per monitor per year. |
| `incidents` | Outage periods with cause and duration. Drives the incident pages, the status page and the 90-day bars' downtime. |
| `alert_channels` | Where to notify (email, Telegram chat, webhook URL) in a JSONB `config`, because each type needs different fields. |
| `alert_deliveries` | One row per (event, channel). It's both the **outbox** and the **idempotency ledger**, and doubles as the delivery log in the UI. |
| `status_pages`, `status_page_monitors` | Public pages and which monitors they show, in order. |

All timestamps are `timestamptz`, so time-bucketing (`date_trunc`, `date_bin`) never depends on a session's timezone.

### Indexes, and the query each one serves

| Index | Serves |
| --- | --- |
| `monitors_due_active_idx` on `(next_check_at) WHERE is_paused = false` (partial) | The scheduler's query, every second. Partial, so paused monitors don't bloat it. |
| `monitors (user_id, created_at)` | The dashboard list (`WHERE user_id = ? ORDER BY created_at`). |
| `check_results (monitor_id, checked_at DESC)` | "Last 30 checks" (sparklines, via `LATERAL ... LIMIT 30`), the paginated check log, 24h charts, and rollup range scans. |
| `check_results (checked_at)` | The retention `DELETE ... WHERE checked_at < cutoff`. |
| `hourly_stats PRIMARY KEY (monitor_id, hour)` | The upsert target for rollups, and the range scan for 7d/30d/90d charts. |
| `incidents_one_open_per_monitor` **UNIQUE** `(monitor_id) WHERE resolved_at IS NULL` (partial) | A database-level guarantee that a monitor has at most one open incident, even if application logic had a bug. |
| `incidents (monitor_id, started_at DESC)` | Incident history per monitor. |
| `incidents_open_idx (started_at DESC) WHERE resolved_at IS NULL` | Open-incident counts on the overview. |
| `alert_deliveries (dedupe_key)` **UNIQUE** | Idempotency: the same alert can't be recorded twice. |
| `refresh_tokens (token_hash)` **UNIQUE**, `(family_id)` | Token lookup and family revocation. |

Prisma's schema language can't express partial indexes, so those three are hand-written at the end of the migration file.

### Pagination

Check results use **keyset pagination**: the cursor is `(checked_at, id)` of the last row, and the next page is `WHERE (checked_at, id) < cursor`. OFFSET would make page 100 scan and discard 2,500 rows, and new rows arriving at the top would shift pages and show duplicates. A keyset cursor is stable and every page costs the same.

---

## 4. Why these technologies

### BullMQ (Redis) for jobs, vs cron vs Kafka vs a Postgres queue

| Option | Why not (here) |
| --- | --- |
| **cron / `setInterval` in one process** | Single point of failure, no retries, no concurrency control, and a second instance would duplicate every check. |
| **Kafka** | Excellent for very high-throughput event *streams* with replay, but it's a log, not a job queue. No per-job retries with backoff, no delayed jobs, no "is this job id already queued" dedupe without building them yourself. Heavy to operate. Worth it later for the *results stream* at very large scale (see §7). |
| **Postgres as the queue** (`SKIP LOCKED` polling, pg-boss) | Genuinely viable, and Pulse already uses `SKIP LOCKED` for scheduling. But checks are high-churn, short-lived work, and putting that churn in the main OLTP database competes with user queries. |
| **BullMQ** (chosen) | Redis-backed, atomic Lua scripts, job ids for dedupe, retries with exponential backoff, concurrency per worker, job schedulers that run once per fleet, graceful shutdown, and a mature dashboard ecosystem. Redis is already needed for pub/sub and caching. |

### PostgreSQL vs a time-series database

Check results *are* time-series data. A TSDB (TimescaleDB, InfluxDB, ClickHouse) gives you compression, automatic partitioning and continuous aggregates. But the product also needs relational integrity (users → monitors → incidents → deliveries), transactions spanning "insert result + open incident + write outbox", and unique constraints. Plain Postgres does both well at this scale with the rollup + retention design. **TimescaleDB is the natural next step** because it's a Postgres extension: same SQL, same transactions, with hypertables for `check_results`. See §7.

### WebSockets (Socket.IO) vs polling vs SSE

- **Polling** every 5 seconds × 1,000 open dashboards = 200 requests per second of mostly "nothing changed", and still up to 5 seconds stale.
- **Server-Sent Events** would work (traffic is one-way, server to client) and are simpler. Socket.IO was chosen for automatic reconnection, rooms, the long-polling fallback for hostile proxies, and handshake auth.
- The API is the socket server; workers talk to it only through Redis pub/sub, so neither knows about the other's instances.

### Fastify vs Express vs NestJS

Fastify is fast, has first-class async/await error handling, encapsulated plugins (the protected-route scope in [app.ts](../apps/api/src/app.ts) is a plugin with an `onRequest` auth hook) and `inject()` for testing without opening a port. NestJS adds structure (DI, decorators) that pays off in large teams but is ceremony for a codebase this size.

### Prisma

Typed queries, a readable schema, and migrations. Where Prisma's abstraction gets in the way (`FOR UPDATE SKIP LOCKED`, `percentile_cont`, `date_bin`, `LATERAL`, partial indexes), the code drops to `$queryRaw` with tagged templates, which are still parameterised and safe from SQL injection.

### Next.js App Router + TanStack Query

The marketing page and the public status page benefit from server rendering (fast first paint, works without JS, crawlable). The dashboard is highly interactive and realtime, so it's a client app where TanStack Query is the single cache that both REST responses and WebSocket events write into.

### Cookies vs localStorage for tokens

Tokens live in **httpOnly** cookies, so JavaScript, including any injected by an XSS bug, can't read them. `SameSite=Lax` blocks cross-site POSTs (CSRF) while still allowing normal navigation. The access token is short-lived (15 minutes) and stateless (no DB hit per request). The refresh token is opaque, stored hashed, rotated on every use, and revocable.

---

## 5. Hard problems and how they're solved

### 1. Duplicate checks with many workers

Two layers, each sufficient on its own:

1. **`FOR UPDATE SKIP LOCKED` claim + advance** in one statement, so a slot is claimed by one scheduler.
2. **Deterministic BullMQ job ids** (`check_<monitor>_<slot>`), so even a duplicate enqueue is dropped by Redis.

And a third for *results*: the **monitor row lock** while applying a result, plus a **stale-result guard** (`if last_checked_at > this.checked_at, record the data but don't move the state machine`). A slow check that finishes after a newer one can't flip the state backwards.

Verified: [scheduler.test.ts](../apps/worker/test/scheduler.test.ts) runs 6 concurrent schedulers over 40 due monitors and asserts each is claimed exactly once. In the Docker stack (2 worker replicas) a SQL check for duplicate `(monitor, second)` pairs returns 0.

### 2. Flapping and false alerts

The internet is noisy: a single packet loss or a 1-second GC pause on the target causes one failed check. Paging someone for that trains them to ignore alerts. So:

- **2 consecutive failures** before DOWN (`FAILURE_THRESHOLD` in [constants.ts](../packages/shared/src/constants.ts)).
- **1 success** to recover, because recovery should be reported fast.
- **Alternating fail/success never alerts** (a test covers this).
- The dashboard still *shows* the single failure (amber "confirming…" and a red tick), so nothing is hidden.

The trade-off: detection latency is about 2 × interval. Real products add **multi-region confirmation** (see §7) instead of raising the threshold.

### 3. Alert idempotency: never double-send

The failure modes are subtle, so here is each one with its fix:

| What could go wrong | Protection |
| --- | --- |
| The same DOWN transition is processed twice (job retried, race) | The row lock serialises transitions, so the second sees `status = DOWN` and emits no event. |
| The same alert row is created twice | `alert_deliveries.dedupe_key` is **UNIQUE** (`incident:<id>:down:<channelId>`), and inserts use `ON CONFLICT DO NOTHING`. |
| The worker crashes after committing the incident, before enqueueing the alert | **Transactional outbox**: the delivery row was committed with the incident; the sweeper re-enqueues it. |
| The same delivery is enqueued twice (sweeper + original) | BullMQ `jobId = delivery_<id>` dedupes, and `claim()` is a compare-and-swap that only one worker can win. |
| Two alert workers pick it up concurrently | Same CAS: `UPDATE ... WHERE status IN (PENDING, FAILED)` returns 1 row to exactly one of them. |
| A worker crashes *mid-send* | The lease (`locked_until`) expires after 60 s; the delivery becomes claimable again. |
| The provider accepted the email, then we crashed before `markSent` | The retry sends the **same idempotency key** (Resend `Idempotency-Key`, webhook `X-Pulse-Delivery`), so the provider or receiver drops the duplicate. |

The honest summary: across a network boundary, exactly-once is impossible in general. What Pulse achieves is **at-least-once delivery + idempotent receivers = effectively once**. Telegram has no idempotency key, so a crash in the few milliseconds between "Telegram accepted" and "row marked SENT" could duplicate one message. That's documented as a known limitation. See [dispatcher.test.ts](../apps/worker/test/dispatcher.test.ts): 10 concurrent deliveries of the same row → 1 send.

### 4. SSRF (server-side request forgery)

A monitoring service makes HTTP requests to URLs that users type. Without protection, a user enters `http://169.254.169.254/latest/meta-data/iam/` and your worker hands them your cloud credentials, or `http://localhost:6379` and talks to your Redis.

Defence in depth:

1. **API validation** ([net.ts](../packages/shared/src/net.ts)): http/https only, no credentials in the URL, no `localhost`, `*.internal` or `*.local`, no literal private IPs (IPv4 RFC 1918, loopback, link-local, CGNAT, multicast; IPv6 loopback, ULA, link-local, IPv4-mapped, NAT64).
2. **Connect-time DNS check** ([guarded-lookup.ts](../apps/worker/src/check/guarded-lookup.ts)): the custom `lookup` function given to the socket resolves the hostname and **rejects private answers before connecting**. The IP that's validated is the exact IP that's connected to, which defeats **DNS rebinding** (a domain that answers 1.2.3.4 when the API validates it and 127.0.0.1 when the worker connects).
3. **Every redirect hop** is re-validated, so a public URL can't 302 to `http://127.0.0.1/admin`.
4. Webhook URLs go through the same checks.
5. The only exception is `SSRF_ALLOWED_HOSTS` (default `flaky`) for the local demo.

### 5. Data growth: rollups and retention

At 30-second checks, one monitor produces 2,880 rows a day, about 1 million a year. Without a plan, `check_results` grows forever and every chart query gets slower.

- **Raw data is kept 7 days**: enough for debugging ("what exactly happened at 03:12?") and the 24h chart.
- **Hourly rollups forever**: count, up count, avg, p95, min and max per monitor per hour. 7d, 30d and 90d views read these.
- Rollups are **recomputed, not incremented**: each run recomputes recent hours from raw rows and upserts. Incremental counters (`up_checks = up_checks + 1`) are faster but drift forever after one double-count. Recompute-and-upsert is idempotent.
- Retention deletes **in batches** to avoid long locks. At larger scale, partitioning makes this `DROP PARTITION` (§7).
- **Percentiles can't be averaged.** A 7-day p95 is approximated as the success-weighted mean of hourly p95s. The exact fix is storing a mergeable sketch (t-digest or HDRHistogram) per hour. Interviewers love this one.

### 6. Caching the public status page

Status pages are the only unauthenticated endpoint and they get traffic exactly when things are broken (everyone refreshes during an outage). The response is cached in Redis for 30 s (`x-cache: HIT/MISS`), invalidated when an incident opens or closes or the page is edited, and sent with `Cache-Control: public, max-age=15, stale-while-revalidate=30` so a CDN could absorb most traffic. Unknown slugs are negative-cached too, so random-slug scans don't hit Postgres. It also has its own rate limit.

### 7. Authentication details

- **Rotation with reuse detection** ([tokens.ts](../apps/api/src/lib/tokens.ts)): each refresh revokes the old token and issues a new one in the same family. If a *revoked* token is presented again, it was copied, so the whole family is revoked and both the attacker and the user must sign in again.
- **The two-tabs problem:** two tabs refreshing simultaneously would look like reuse. A 20-second grace window, plus an optimistic `UPDATE ... WHERE revoked_at IS NULL`, lets the loser get a new access token without killing the session. The client also dedupes concurrent refreshes in one tab ([api.ts](../apps/web/lib/api.ts)).
- **No user enumeration:** login runs bcrypt against a dummy hash when the email doesn't exist, so response time and message are identical.
- **Rate limits** are stored in Redis so they hold across API instances: 300/min global, 20/min on auth, 5/min on test alerts, 120/min on public pages.

### 8. Multi-tenancy

Every query includes `userId` from the verified token: `findFirst({ where: { id, userId } })`. A monitor owned by someone else returns **404, not 403**, so IDs can't be probed. Status pages verify that every listed monitor belongs to the caller. [monitors.test.ts](../apps/api/test/monitors.test.ts) tries every route with another user's monitor ID.

---

## 6. What happens when things break

| Failure | Effect | Recovery |
| --- | --- | --- |
| A worker process crashes mid-check | That check's job fails; one data point is missing. | The next slot runs normally. Other workers keep going. |
| All workers down for 10 minutes | No checks; monitors' `next_check_at` falls behind. | On restart the scheduler skips missed slots (no burst) and resumes. |
| Worker dies between commit and enqueueing alerts | Delivery rows sit in `PENDING`. | The outbox sweeper enqueues them within ~90 s. |
| Alert provider down | Deliveries fail and BullMQ retries 5 times with exponential backoff (5s, 10s, 20s, ...). | Visible as "Failed, retrying" in the Alerts page. |
| Redis restarts | Queues persist (AOF on, `noeviction`). Sockets reconnect automatically. | Scheduler resumes; in-flight jobs are retried or re-scheduled. |
| Redis down | No new checks enqueued; rate limiting fails open; realtime pauses. | Postgres state is intact; everything resumes when Redis returns. |
| Postgres down | API returns 500s; workers fail jobs. | `next_check_at` is in Postgres, so nothing is "lost", only not checked. |
| API instance dies | Its sockets reconnect to another instance. | Stateless; no data loss. |
| SIGTERM during deploy | Workers stop taking jobs and finish in-flight ones (`worker.close()`), the scheduler stops claiming, then connections close. | `stop_grace_period: 20s` in Compose. |

---

## 7. Scaling to 1 million monitors

Start with numbers. 1M monitors at an average 60 s interval = **~16,700 checks per second**, so ~16,700 result rows per second, **1.44 billion rows a day**, roughly 100 GB a day of raw data before compression. Each part of the design changes as follows.

### Checking capacity
Checks are I/O-bound: a worker with concurrency 200 doing ~300 ms checks handles ~650 checks per second. **~30 worker processes**, autoscaled on queue depth (BullMQ `waiting` count is the metric). Use separate queues per interval tier so 30-second monitors can't be starved by a backlog of 5-minute ones.

### The scheduler
One `SKIP LOCKED` query claiming 16,700 rows per second is a hot spot on a single table. Options, in order of effort:
- **Shard by monitor ID**: N schedulers each own `hash(id) % N`, which removes contention entirely.
- **A time wheel in Redis**: a sorted set scored by `next_check_at`, popped with `ZRANGEBYSCORE` + `ZREM` in a Lua script. Postgres stays the source of truth and the wheel is rebuilt from it on startup.
- Add **jitter** to `next_check_at` at creation so monitors spread evenly instead of all firing at :00.

### Storing results
- **Partition `check_results` by day** (native Postgres partitioning or pg_partman). Retention becomes `DROP TABLE check_results_2026_11_28`: instant, no vacuum, no bloat.
- Better: **TimescaleDB hypertables**, which add chunking, **native compression** (often 10–20× for this shape of data) and **continuous aggregates** that replace the rollup job.
- At the extreme, write results to **Kafka** and let consumers fan out: one writes rollups, one writes to **ClickHouse** for analytics, one drives the state machine. The state machine itself only needs a **per-monitor key-value state** (status, failure count), which could live in Redis and be partitioned by monitor ID, so all results for a monitor go to the same consumer. That removes the row lock.

### Database
- Put **PgBouncer** in front of Postgres (transaction pooling); dozens of workers × pool size will otherwise exhaust connections.
- Read replicas for dashboards and status pages; the primary handles writes.
- Batch inserts: workers buffer results for 100 ms and use one multi-row `INSERT`.

### Correctness at scale: multi-region checking
A single checker in one region can't tell "the site is down" from "my region's network is down". Real monitors run **checkers in 3+ regions** and only declare DOWN on a **quorum** (for example 2 of 3 regions fail). This is also the main defence against false alerts at scale, rather than raising the failure threshold. Each region writes results tagged with `region`; the state machine consumes "latest result per region".

### Realtime and alerts
- Socket.IO with many API instances: the "every instance subscribes" pattern sends every event to every instance. At high event rates, partition the Redis channel per user shard, or use the Socket.IO Redis Streams adapter.
- Don't push every check to the browser at 16k/s; aggregate per user and throttle to about 1 update per second per monitor shown.
- Alert storms: a cloud-region outage can take down 50,000 monitors at once. Group alerts per user ("12 monitors are down") with a short batching window, and enforce per-channel provider rate limits.

### Multi-tenant fairness
Per-tenant quotas on monitors and minimum intervals, and per-tenant concurrency limits in the check queue (BullMQ Pro groups, or a queue per tier), so one large customer can't delay everyone else's checks.

---

## 8. Known limitations and honest trade-offs

- **Single region**: a network problem near the worker looks like an outage. See multi-region quorum above.
- **p95 over 7d/30d is approximate** (weighted mean of hourly p95s). The fix is storing a t-digest per hour.
- **Telegram alerts are at-least-once**, not effectively-once (no provider idempotency key).
- **Access tokens can't be revoked** before they expire (15 min). That's the price of stateless JWTs; mitigated by the short TTL. A deny-list in Redis would close the gap.
- **Pausing during an outage** closes the open incident without a recovery alert, by design.
- **Docker images reuse the workspace `node_modules`**: simple and reliable with pnpm + Prisma, but larger than necessary. `pnpm deploy --prod` per app would trim them.
- **`bcryptjs`** (pure JS) is used instead of native `bcrypt` to avoid native builds in Alpine/Debian images. Same algorithm, slightly slower.
- **Check concurrency is per process** (50); there's no global per-target rate limit. Many users monitoring the same URL each generate their own traffic.
