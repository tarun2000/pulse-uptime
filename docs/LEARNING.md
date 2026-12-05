# Learning Pulse

A study guide for this codebase: what to read and in what order, exercises that make you touch every moving part, the interview questions you should be ready for, and how to describe the project on a resume.

Read [ARCHITECTURE.md](ARCHITECTURE.md) sections 1 and 2 first. They give you the map; this guide walks the territory.

---

## Part 1: A guided tour of the code

Read in this order. Each step builds on the previous one. Budget about 3 hours for a first pass.

### 1. The domain rules: [packages/shared/src/state-machine.ts](../packages/shared/src/state-machine.ts)
Start with the smallest, most important file. Forty lines decide when a monitor is UP or DOWN.
**Look for:** why `transition()` is a *pure* function, why one failure doesn't change `status`, and what `event` is used for. Then read its tests in [packages/shared/test/state-machine.test.ts](../packages/shared/test/state-machine.test.ts) and notice the flapping test.

### 2. The data model: [packages/db/prisma/schema.prisma](../packages/db/prisma/schema.prisma)
Then the bottom of the [migration SQL](../packages/db/prisma/migrations/20261205000000_init/migration.sql).
**Look for:** which columns on `monitors` are *configuration* and which are *current state*; why `check_results.id` is a `BigInt`; the three hand-written partial indexes and the comment on each; `alert_deliveries.dedupe_key`.

### 3. The scheduler: [apps/worker/src/scheduler.ts](../apps/worker/src/scheduler.ts)
**Look for:** the single SQL statement in `claimDueMonitors`. Work out by hand what happens to `next_check_at` when a monitor is on time, and when the worker was down for an hour. Find where the BullMQ `jobId` is built and why it includes the slot.

### 4. Doing one check: [apps/worker/src/check/http-check.ts](../apps/worker/src/check/http-check.ts)
**Look for:** why a new `Agent` is created per check, where the deadline lives, the redirect loop, and `describeError()`. Then read [guarded-lookup.ts](../apps/worker/src/check/guarded-lookup.ts) and answer this: *why is SSRF checked here, at connect time, and not only in the API?*

### 5. Applying a result: [apps/worker/src/check/process-result.ts](../apps/worker/src/check/process-result.ts)
The most important file in the repo.
**Look for:** `FOR UPDATE`, the stale-result guard, where the state machine is called, and that alert rows are created *inside* the transaction. Then read [processor.ts](../apps/worker/src/check/processor.ts) to see what happens *after* commit and why the order matters.

### 6. Alerts: [apps/worker/src/alerts/outbox.ts](../apps/worker/src/alerts/outbox.ts), then [dispatcher.ts](../apps/worker/src/alerts/dispatcher.ts)
**Look for:** `skipDuplicates`, `jobId: delivery_<id>`, the conditional `updateMany` in `claim()` (a compare-and-swap), the lease, and the idempotency key passed to senders. Read [dispatcher.test.ts](../apps/worker/test/dispatcher.test.ts): the in-memory store mirrors the SQL semantics so the race can be tested in milliseconds.

### 7. Background jobs: [apps/worker/src/maintenance.ts](../apps/worker/src/maintenance.ts) and [packages/db/src/rollup.ts](../packages/db/src/rollup.ts)
**Look for:** `upsertJobScheduler` (runs once across the fleet), why rollups *recompute* instead of increment, `FILTER (WHERE ok)` on the latency aggregates, and batched deletes.

### 8. The worker entrypoint: [apps/worker/src/index.ts](../apps/worker/src/index.ts)
**Look for:** `WORKER_ROLES`, `maxRetriesPerRequest: null`, and the shutdown order.

### 9. The API shell: [apps/api/src/app.ts](../apps/api/src/app.ts)
**Look for:** how public and protected routes are two Fastify plugin scopes, the error handler mapping Zod and Prisma errors to HTTP, and rate limiting with Redis.

### 10. Auth: [apps/api/src/lib/tokens.ts](../apps/api/src/lib/tokens.ts) and [routes/auth.ts](../apps/api/src/routes/auth.ts)
**Look for:** token hashing, the `familyId`, `rotateRefreshToken()`'s four outcomes, the grace window, and the dummy-hash trick on login. Then [apps/api/test/auth.test.ts](../apps/api/test/auth.test.ts).

### 11. Reads and analytics: [apps/api/src/routes/monitors.ts](../apps/api/src/routes/monitors.ts) and [lib/stats.ts](../apps/api/src/lib/stats.ts)
**Look for:** `ownMonitor()` (tenant isolation), the keyset cursor, the `LATERAL` sparkline query, and the "24h from raw, 7d/30d from rollups" split.

### 12. Realtime end to end: [apps/api/src/realtime.ts](../apps/api/src/realtime.ts) → [apps/web/lib/realtime.tsx](../apps/web/lib/realtime.tsx)
**Look for:** cookie auth in the Socket.IO handshake, `io.local`, and how events patch the TanStack Query cache with `setQueryData` instead of refetching.

### 13. The frontend: [apps/web/lib/api.ts](../apps/web/lib/api.ts), [hooks/use-monitor-actions.ts](../apps/web/hooks/use-monitor-actions.ts), [app/(app)/monitors/page.tsx](../apps/web/app/(app)/monitors/page.tsx)
**Look for:** the single shared refresh promise, optimistic updates with rollback, and how loading, empty and error states are each handled.

### 14. Shipping: [docker/app.Dockerfile](../docker/app.Dockerfile), [docker-compose.yml](../docker-compose.yml), [.github/workflows/ci.yml](../.github/workflows/ci.yml)
**Look for:** build targets, `depends_on` conditions (`service_healthy`, `service_completed_successfully`), the migrate-then-seed one-shot service, and `replicas: 2`.

---

## Part 2: Ten hands-on exercises

Ordered easy → hard. Each has a goal, hints, and how to know you're done. No solutions: struggling a bit is the point.

### Exercise 1: Watch an outage end to end (easy)
**Goal:** trace one incident through every component.
**Hints:** `curl -X POST localhost:8081/_control/down`. Run `docker compose logs -f worker` in one terminal; keep the dashboard and Mailpit (localhost:8025) open. Afterwards, find the incident and its `alert_deliveries` rows with `docker compose exec postgres psql -U pulse`.
**Done when:** you can say, with timestamps from the logs, when the first failure happened, when the incident opened, when the email was sent, and why the gap is about 30 seconds.

### Exercise 2: Kill the worker and observe the queue (easy)
**Goal:** see what queues buy you.
**Hints:** `docker compose stop worker`. Watch `redis-cli -n 0 LLEN bull:checks:wait` (or `ZCARD` on `bull:checks:delayed`). Note that the scheduler also stopped, so nothing new is enqueued. Now run only checkers: start one worker with `WORKER_ROLES=checks` and another with `WORKER_ROLES=scheduler`.
**Done when:** you can explain what happens to `next_check_at` while workers are down, and why there's no burst of catch-up checks when they return (find the `CASE` in `claimDueMonitors`).

### Exercise 3: Prove there are no duplicate checks (easy)
**Goal:** verify a distributed-systems claim instead of trusting it.
**Hints:** `docker compose up -d --scale worker=4`. After 5 minutes, write a SQL query that finds any monitor with two `check_results` within the same interval slot.
**Done when:** your query returns zero rows, and you can name the two independent mechanisms that guarantee it.

### Exercise 4: Add a "degraded" status for slow responses (medium)
**Goal:** extend the state machine and see how far one change ripples.
**Hints:** add an optional `degradedThresholdMs` to monitors (schema, migration, Zod schema, form). Decide: is DEGRADED a state-machine status, or a flag computed from latency? Does it open an incident? Does it alert? Update the status dot, the public status page's "overall" logic, and the state-machine tests first (TDD).
**Done when:** a monitor whose responses exceed the threshold shows amber everywhere, the tests describe the rules, and the status page reports "Degraded performance".

### Exercise 5: Add a Slack alert channel (medium)
**Goal:** follow the alert pipeline's extension points.
**Hints:** a Slack incoming webhook is a URL you POST JSON to. You need: a new `AlertChannelType` enum value (migration), a branch in `alertChannelSchema`, a sender in `apps/worker/src/alerts/senders/`, a `renderAlert` variant using Slack blocks, and a UI option. Reuse the SSRF-guarded agent from the webhook sender.
**Done when:** "Send test" posts to a real Slack channel, and a forced outage produces exactly one message.

### Exercise 6: Make the 7-day p95 exact (medium)
**Goal:** understand why percentiles don't aggregate.
**Hints:** first prove the problem. Create two hours of synthetic data where the weighted mean of hourly p95s differs a lot from the true p95. Then fix it, either by computing exact p95 from raw data for ranges ≤ 7 days, or by storing a mergeable sketch per hour (a fixed-bucket histogram in a `jsonb` column is the simplest: 0–10ms, 10–20ms, ...).
**Done when:** a test shows your 7-day p95 matches `percentile_cont` over raw data within one bucket width.

### Exercise 7: Per-user alert batching (medium-hard)
**Goal:** handle an alert storm.
**Hints:** if 30 of a user's monitors go down within 60 seconds (say their cloud region failed), they should get one email listing all 30, not 30 emails. Look at BullMQ delayed jobs and a per-user `jobId` like `digest_<userId>_<minute>`. Keep idempotency: a digest must still never send twice.
**Done when:** forcing 5 monitors down together produces one email, and the recovery produces one email.

### Exercise 8: Partition `check_results` by day (hard)
**Goal:** the first real scaling step from ARCHITECTURE §7.
**Hints:** Postgres declarative partitioning: `PARTITION BY RANGE (checked_at)`. The primary key must include the partition key. Write a maintenance job that creates tomorrow's partition and drops partitions older than 7 days instead of `DELETE`. Prisma can't express this in `schema.prisma`, so hand-edit a migration. Measure: run `EXPLAIN ANALYZE` on the 24h chart query before and after.
**Done when:** retention is a `DROP TABLE`, the rollup and chart queries still work, and `EXPLAIN` shows partition pruning.

### Exercise 9: Multi-region confirmation (hard)
**Goal:** the correct way to reduce false alerts.
**Hints:** add a `REGION` env var to workers and a `region` column on `check_results`. Run two worker services with different regions in Compose. Change the rule: DOWN only when at least 2 regions' most recent results are failing. The row lock in `processCheckResult` still serialises decisions, but the input is now "latest result per region".
**Done when:** making the flaky server fail only for requests from one region (hint: look at a request header you could add per region) does *not* open an incident.

### Exercise 10: Replace the scheduler with a Redis time wheel (hard)
**Goal:** feel the trade-off between a database scheduler and an in-memory one.
**Hints:** a sorted set `schedule` scored by next-run epoch ms. A Lua script atomically pops members with score ≤ now and re-adds them at score + interval. Postgres remains the source of truth: on boot, rebuild the set from `monitors`; on create, edit, pause or delete, update the set from the API. Run a load test (seed 50,000 monitors with a script) and compare the Postgres CPU of the old and new schedulers.
**Done when:** you can argue, with your own measurements, at what monitor count the time wheel is worth its extra consistency risk.

---

## Part 3: 25 interview questions about this project

Answers are written the way you'd say them out loud: first the direct answer, then the reasoning, then the trade-off.

### System design

**1. Walk me through what happens when a monitored site goes down.**
The scheduler claims the monitor when its `next_check_at` passes and enqueues a BullMQ job. A worker makes the request, which fails, and in one transaction it locks the monitor row, inserts the check result and runs the state machine. On the first failure the monitor stays UP with `consecutive_failures = 1`. Thirty seconds later the second failure flips it to DOWN, which in the same transaction inserts an incident and one `alert_deliveries` row per channel. After commit the worker enqueues the alert jobs and publishes a Redis event; the API relays it over Socket.IO and the dashboard turns red. An alert worker claims each delivery with a compare-and-swap, sends it with an idempotency key and marks it SENT. Recovery is the mirror image after one success.

**2. Why separate the API and the worker?**
They have opposite workload shapes. The API serves humans and must be fast and predictable. Workers do slow, failure-prone network I/O whose volume depends on how many monitors exist, not how many users are online. Separating them isolates failures (a wave of timeouts can't slow the dashboard) and lets each scale on its own metric: API on request rate, workers on queue depth.

**3. How do you guarantee a monitor isn't checked twice when you run several workers?**
Two independent layers. First, the scheduler claims due rows with `SELECT ... FOR UPDATE SKIP LOCKED` and advances `next_check_at` in the same statement, so concurrent schedulers each get disjoint rows. Second, each job's id is `check_<monitor>_<slot>`, and BullMQ rejects a duplicate id. Then, at the result layer, a row lock and a stale-result guard ensure that even out-of-order results can't corrupt state. I tested the first layer with six concurrent schedulers in an integration test and checked the running system with a SQL query for duplicate slots.

**4. Why is the schedule in Postgres rather than BullMQ repeatable jobs?**
Single source of truth. With repeatable jobs, every create, edit, pause and delete must update both Postgres and Redis consistently, and a mismatch means ghost checks or missing checks. With `next_check_at` in Postgres, the queue only ever holds work that's due now, and Redis can be wiped without losing the schedule. The cost is a query every second, which a partial index makes cheap. At very large scale I'd move to a Redis time wheel rebuilt from Postgres.

**5. How would you scale this to a million monitors?**
That's about 17k checks per second. Workers scale horizontally on queue depth. The scheduler shards by monitor-id hash or moves to a Redis sorted-set time wheel. `check_results` becomes day-partitioned or a TimescaleDB hypertable with compression and continuous aggregates, so retention is dropping a partition. Add PgBouncer, batch inserts and read replicas. For correctness, multi-region checkers with quorum before declaring DOWN. And alert grouping, so a cloud-region outage sends one digest per user instead of thousands of emails.

### Trade-offs

**6. Why require two consecutive failures? Isn't that slower?**
Yes, detection takes about two intervals instead of one. But a single failed check is often noise: packet loss, a GC pause, a deploy blip. Alerting on it produces false pages, and people learn to ignore pages, which is worse than a 30-second delay. Recovery needs only one success because reporting good news late has no benefit. The better long-term fix is multi-region confirmation, which cuts false positives without adding latency.

**7. Postgres for time-series data: wouldn't a TSDB be better?**
For raw metrics at very large scale, yes. But this data is deeply relational (users, monitors, incidents, deliveries), and the key correctness property is a single transaction that writes a result, changes state, opens an incident and writes the outbox. Postgres with hourly rollups, 7-day raw retention and the right indexes handles this scale comfortably. TimescaleDB is the planned next step precisely because it keeps Postgres semantics.

**8. Why WebSockets instead of polling?**
Polling costs scale with open dashboards, not with events, and is stale by up to one interval. With push, the server sends only on change and the UI updates within milliseconds. I chose Socket.IO over SSE for reconnection, rooms and the long-polling fallback, though SSE would also work since traffic is one-way.

**9. Why BullMQ and not Kafka?**
I need a job queue (per-job retries with backoff, delayed jobs, dedupe by id, concurrency limits), not an event log. Kafka gives none of those out of the box and is much heavier to run. Kafka would make sense later for the results *stream* at very high throughput, feeding several consumers like rollups, analytics and the state machine.

**10. You store tokens in cookies. What about CSRF?**
`SameSite=Lax` stops browsers from sending the cookie on cross-site POST, PUT, PATCH and DELETE, which covers the classic CSRF form attack. CORS allows only the app's origin with credentials, and state-changing endpoints use JSON bodies, which can't be sent cross-site without a preflight. The benefit of httpOnly cookies is that XSS can't exfiltrate the token, which localStorage can't offer.

**11. Why do rollups recompute instead of incrementing counters?**
Idempotency. An increment applied twice, by a retried job or two workers, is wrong forever. Recomputing an hour from raw rows and upserting gives the same answer no matter how often it runs, and it naturally picks up late-arriving results. The cost is rescanning a few recent hours each minute, which is cheap with the `(monitor_id, checked_at)` index. The one rule is never to recompute an hour older than raw retention.

### Reliability and correctness

**12. How do you make sure alerts are never sent twice?**
Layers. The dedupe key on `alert_deliveries` is unique, so the same event can't create two rows. The BullMQ job id is the delivery id, so it can't be queued twice concurrently. `claim()` is a conditional UPDATE, so only one worker can take the send lease. And the provider gets an idempotency key, so a retry after "sent but crashed before marking SENT" is dropped by Resend or the webhook receiver. Strictly that's at-least-once plus idempotent receivers; true exactly-once across a network isn't possible. Telegram has no idempotency key, so that one channel has a tiny duplicate window, which I document.

**13. What's the transactional outbox and why do you need it?**
If you write to the database and then publish to a queue as two separate steps, a crash between them loses the message, or you publish something that was rolled back. The outbox writes the message as a row *in the same transaction* as the business change, here the incident. A relay then publishes it: the worker enqueues right after commit, and a sweeper re-enqueues any row still pending after a minute. The incident and its alert intent are atomic.

**14. Why lock the monitor row while processing a result?**
To serialise state transitions per monitor. Without it, two concurrent failing results can both read `consecutive_failures = 1` and both open an incident. `SELECT ... FOR UPDATE` makes the second wait and read the committed value. The lock is per-row and held only for a few milliseconds, so different monitors never contend. There's also a partial unique index allowing only one open incident per monitor, as a last line of defence.

**15. What happens if a check takes longer than the interval?**
The timeout must be shorter than the interval (validated), and the deadline covers redirects and the body read, so a check can't run past it. Even so, results can arrive out of order across workers. The stale-result guard compares `checked_at` with the monitor's `last_checked_at`: an older result is recorded as data but can't move the state machine.

**16. How do you protect against SSRF?**
In layers. The API rejects non-HTTP schemes, credentials in URLs, internal hostnames and literal private IPs, including IPv6 forms like IPv4-mapped and NAT64. The real control is in the worker: a custom DNS `lookup` passed to the socket rejects private answers at connect time, so the validated IP is the connected IP, which defeats DNS rebinding. Every redirect hop is re-validated, and webhook URLs get the same treatment. Each layer has tests.

**17. How does refresh-token rotation detect theft?**
Every refresh revokes the presented token and issues a new one in the same family. A legitimate client only ever holds the newest token. If a revoked one shows up, a copy exists somewhere, so the whole family is revoked and everyone has to sign in again. The subtlety is two tabs refreshing at once, which looks like reuse. A 20-second grace window plus an optimistic `UPDATE ... WHERE revoked_at IS NULL` handles that race.

### Debugging and operations

**18. A user says they got two DOWN emails for one outage. How do you investigate?**
First check whether it was one incident or two. Two incidents means the monitor recovered briefly in between; that's flapping, it's correct behaviour, and maybe they need a higher threshold. If it was one incident, look at `alert_deliveries` for that incident: one row per channel? Do they have two channels pointing at the same address? Check `attempts`; more than one means a retry, so check whether the provider received our idempotency key. Then the worker logs for that delivery id around the send time.

**19. The dashboard shows a monitor as UP but the user says the site is down. Why could that be?**
Several possibilities. The expected status range is too broad (a 500 page counted as "up" because someone set `200-599`). The site returns 200 with an error page, which needs a keyword check. The failure is regional and our checker is in a different region. Or only one check has failed so far, so it's still in "confirming". I'd look at the recent checks table, the raw status codes and the keyword config.

**20. Checks are falling behind. How do you find out why?**
Measure queue depth over time. If waiting jobs grow, workers can't keep up: look at check latency (are many targets timing out, holding concurrency slots?) and add workers or raise concurrency. If the queue is empty but monitors are late, the scheduler is the bottleneck: check the claim query's duration and the partial index with `EXPLAIN`. Also check Postgres connections; a pool exhausted by result transactions makes everything wait.

**21. Postgres CPU spikes every hour. What would you check?**
The hourly retention job. A large `DELETE` touches many index pages and produces dead tuples for autovacuum. It's already batched, but at high volume the real fix is partitioning so retention becomes `DROP TABLE`. I'd confirm with `pg_stat_statements`, then look at the rollup job's query plan in case it's scanning more than the last few hours.

**22. How do you deploy without losing in-flight checks or alerts?**
On SIGTERM the worker stops the scheduler, then calls `worker.close()`, which stops taking new jobs and waits for in-flight ones, then closes connections. Compose gives it a 20-second grace period. Anything still missed is covered by design: a missed check is one missing data point, and an un-enqueued alert is picked up by the outbox sweeper. The API is stateless and sockets reconnect.

### Code and design choices

**23. Why put the state machine in a shared package as a pure function?**
Because it's the most important business rule and the easiest to get subtly wrong. As a pure function it's tested exhaustively in milliseconds with no database: flapping, thresholds, paused, pending. Keeping I/O out of it means process-result only orchestrates: lock, call `transition()`, persist. Sharing it also lets the frontend explain states consistently.

**24. How is the code tested, and what don't the tests cover?**
Three layers. Pure unit tests for the state machine, SSRF IP rules and parsing. Worker tests that run the HTTP checker against a real local server: timeouts, redirects, keyword, resets, and SSRF via redirect and DNS. Integration tests against real Postgres and Redis for scheduler concurrency, row-lock serialisation, rollup idempotency, auth rotation and tenant isolation. The alert dispatcher's race logic is tested with an in-memory store that mirrors the SQL compare-and-swap. Not covered: browser end-to-end tests (I'd add Playwright for sign-up → create monitor → see the check) and load tests of the scheduler.

**25. What would you change if you started again?**
I'd put `region` on check results from day one, since multi-region is how serious monitors avoid false positives and it's painful to retrofit. I'd store a latency histogram per hour instead of a single p95, so any range's percentile is exact. And I'd use day-partitioning on `check_results` from the start: it costs almost nothing early and avoids a risky migration on a huge table later.

---

## Part 4: Resume bullets

Pick 3–4 and adapt the numbers if you extend the project.

- Built **Pulse**, a full-stack uptime-monitoring SaaS (TypeScript, Next.js, Fastify, PostgreSQL, Redis/BullMQ, Socket.IO, Docker), with a horizontally scalable checking engine, real-time dashboards and public status pages.
- Designed a distributed scheduler using Postgres `FOR UPDATE SKIP LOCKED` plus deterministic BullMQ job IDs, guaranteeing **zero duplicate checks across N worker replicas**; verified with concurrency integration tests and production-style runs with 2+ workers.
- Implemented **effectively-once alert delivery** (email, Telegram, signed webhooks) using a transactional outbox, unique dedupe keys, compare-and-swap leases and provider idempotency keys, with exponential-backoff retries and crash recovery.
- Eliminated false alerts with a **pure, fully tested UP/DOWN state machine** (2-strike confirmation, flap-resistant) and row-level locking that serialises concurrent results per monitor.
- Hardened against **SSRF and DNS rebinding** by validating resolved IPs at socket-connect time and re-validating every redirect hop, covering IPv4/IPv6 private, link-local and cloud-metadata ranges.
- Controlled data growth with **7-day raw retention and idempotent hourly rollups** (avg/p95/uptime), cutting 30-day chart queries from ~86k rows to 720 per monitor; added Redis caching and keyset pagination.
- Implemented secure auth: httpOnly cookie JWTs with **rotating refresh tokens and reuse detection**, timing-safe login and Redis-backed rate limiting; enforced tenant isolation across every endpoint.
- Shipped with **105 automated tests** (Vitest, real Postgres/Redis), GitHub Actions CI, and a one-command Docker Compose environment including a fault-injecting demo service.
