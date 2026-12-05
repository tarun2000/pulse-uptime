# Pulse

Website uptime monitoring: HTTP checks every 30 seconds to 5 minutes, incidents that open only when a failure is confirmed, alerts by email, Telegram or webhook that are delivered exactly once, a real-time dashboard and public status pages.

It's built like a production system rather than a demo: a horizontally scalable checking engine on BullMQ, a transactional outbox for alerts, SSRF protection at DNS-resolution time, hourly rollups with retention, and 105 tests.

**Live demo: [pulseuptime.vercel.app](https://pulseuptime.vercel.app)**. Open the dashboard as the read-only demo user, or break the demo server from the landing page and watch Pulse catch it.

![Dashboard](docs/screenshots/dashboard.jpg)

## Screenshots

| Monitor detail | Public status page |
| --- | --- |
| ![Monitor detail](docs/screenshots/monitor-detail.jpg) | ![Status page](docs/screenshots/status-page.jpg) |

| Landing page (live simulation of the alert flow) | Status page on mobile, light theme |
| --- | --- |
| ![Landing](docs/screenshots/landing.jpg) | ![Mobile status page](docs/screenshots/status-page-mobile-light.jpg) |

## Run it

You need Docker. Nothing else.

```bash
cp .env.example .env
docker compose up
```

The first build takes a couple of minutes. Then:

| What | Where |
| --- | --- |
| Dashboard | http://localhost:3000 |
| Demo login | `demo@pulse.dev` / `demo1234` |
| Public status page | http://localhost:3000/status/demo |
| Mailpit (every alert email lands here) | http://localhost:8025 |
| API | http://localhost:4000/health |
| Flaky demo server | http://localhost:8081/_control |

### Watch an outage happen

The `flaky` container randomly goes down for a minute or two every few minutes. You can also force it:

```bash
curl -X POST localhost:8081/_control/down
```

Within about a minute (two failed 30-second checks) the "Flaky demo server" row turns red on the dashboard without a refresh, an incident opens, and a `[DOWN]` email appears in Mailpit. Bring it back:

```bash
curl -X POST localhost:8081/_control/up
```

The next successful check closes the incident with its duration and sends a `[RECOVERED]` email. `POST /_control/auto` returns it to random mode.

To monitor the flaky server from your own account, add a monitor with URL `http://flaky:8080/health`. It's the only private hostname allowed (`SSRF_ALLOWED_HOSTS`).

## Features

**Accounts.** Email and password sign-up with bcrypt. Short-lived JWT access token and a rotating refresh token, both in httpOnly cookies, with reuse detection that revokes a stolen token family. Every query is scoped to the signed-in user.

**Monitors.** Create, edit, pause, resume, delete and check now. GET or HEAD; 30s, 1m or 5m intervals; timeout; expected status codes as ranges (`200-299, 301`); optional "response must contain" keyword. URLs are validated, and private, loopback, link-local and cloud-metadata addresses are blocked, including through redirects and DNS rebinding.

**Checking engine.**
- A scheduler claims due monitors with `FOR UPDATE SKIP LOCKED` and enqueues BullMQ jobs keyed by monitor and time slot.
- Workers run checks with a fresh connection, a hard deadline and readable error reasons.
- A monitor goes DOWN after 2 consecutive failures and comes back UP after 1 success.
- Run any number of workers without duplicate checks (Compose runs two).
- TLS certificate expiry is tracked, with a warning 14 days out.

**Incidents and alerts.** An incident opens on DOWN and closes on recovery with its duration. Alerts go to email (Resend in production, Mailpit and console in development), Telegram (optional) or a signed webhook, through their own queue with retries and idempotency. The same incident event never alerts the same channel twice.

**Dashboard.**
- Overview: monitor count, up/down, 24h uptime, average latency and open incidents.
- Monitor table: live status over Socket.IO, plus a heartbeat strip of the last 30 checks.
- Monitor detail: response-time chart (24h, 7d, 30d) with p95, uptime per range, 90-day uptime bars, paginated check log and incident history.
- ⌘K command palette, `N` for a new monitor, optimistic updates, skeletons, toasts, and dark and light themes.

**Status pages.** Public pages at `/status/:slug` with current status, 90-day bars and the last 14 days of incidents. They're server-rendered, cached in Redis, auto-refresh, and never expose monitor URLs.

**Data.** Raw checks are kept 7 days and rolled up every minute into hourly aggregates (avg, p95, min, max, uptime) that are kept long-term. 7d and 30d charts read the rollups. Keyset pagination throughout, Redis-backed rate limiting, and indexes chosen for each hot query.

## Tech stack

| Layer | Choice |
| --- | --- |
| Monorepo | pnpm workspaces: `apps/web`, `apps/api`, `apps/worker`, `apps/flaky`, `packages/db`, `packages/shared` |
| Frontend | Next.js 15 (App Router), TypeScript, Tailwind, Radix primitives styled in the shadcn pattern, TanStack Query, Recharts, cmdk, Socket.IO client |
| API | Fastify 5, Zod, Socket.IO, `@fastify/rate-limit` (Redis store) |
| Worker | BullMQ, undici, nodemailer, pino |
| Data | PostgreSQL 16 + Prisma (migrations, seed), Redis 7 |
| Infra | Docker Compose, multi-stage Dockerfile, GitHub Actions |
| Tests | Vitest: unit tests plus integration tests against real Postgres and Redis |

## Repository layout

```
apps/
  api/        Fastify REST API + Socket.IO relay          src/routes, src/lib, test/
  worker/     scheduler, HTTP checks, alerts, rollups      src/check, src/alerts, test/
  web/        Next.js app: dashboard, status pages, landing
  flaky/      tiny server that randomly goes down
packages/
  db/         Prisma schema, migrations, seed, rollup SQL
  shared/     zod schemas, state machine, SSRF IP rules, types
docs/         ARCHITECTURE.md, LEARNING.md, screenshots
docker/       Dockerfiles
```

## Local development (without Docker for the apps)

```bash
pnpm install
pnpm infra:up                      # postgres, redis, mailpit, flaky in Docker
sed -e 's#@postgres:#@localhost:#' -e 's#redis://redis#redis://localhost#' \
    -e 's#http://api:4000#http://localhost:4000#' -e 's#SMTP_HOST=mailpit#SMTP_HOST=localhost#' \
    -e 's#http://flaky:8080#http://localhost:8081#' -e 's#SSRF_ALLOWED_HOSTS=flaky#SSRF_ALLOWED_HOSTS=localhost#' \
    .env.example > .env.local && echo "NODE_ENV=development" >> .env.local
set -a; source .env.local; set +a  # so Prisma CLI sees DATABASE_URL
pnpm db:deploy && pnpm db:seed
pnpm dev                           # api :4000, worker, web :3000 with hot reload
```

On the host, the seeded flaky monitor points at `localhost:8081`, which is why `localhost` is allowed past the SSRF guard in `.env.local`. Never do that in production.

## Quality checks

```bash
pnpm lint
pnpm typecheck
pnpm test        # needs Postgres + Redis (pnpm infra:up) and a pulse_test database:
                 # docker compose exec postgres createdb -U pulse pulse_test
                 # DATABASE_URL=postgresql://pulse:pulse@localhost:5432/pulse_test pnpm db:deploy
```

| Suite | Tests | What it covers |
| --- | --- | --- |
| `packages/shared` | 52 | State machine (flapping, thresholds), SSRF IP classification, status-code specs, formatting |
| `apps/api` | 20 | Auth (rotation, reuse detection, rate limits), tenant isolation, SSRF rejection, validation, keyset pagination, status page cache |
| `apps/worker` | 33 | HTTP checks against a local server (timeouts, redirects, keyword, SSRF via redirect and DNS), alert idempotency under races, row-lock serialisation, scheduler `SKIP LOCKED` concurrency, rollups and retention |

CI runs lint, typecheck, tests (with Postgres and Redis service containers), the build and the Docker image build on every push.

## Deployment

The live demo runs on free tiers. Everything redeploys automatically on every push to `main`.

| Part | Host | Notes |
| --- | --- | --- |
| Web (Next.js) | Vercel | Root directory `apps/web`. Proxies `/api/*` to the API, so session cookies are first-party. |
| API + worker + demo server | Render (free web service) | One container (`PULSE_SERVICE=all`, [docker/all-in-one.mjs](docker/all-in-one.mjs)), defined in [render.yaml](render.yaml). Deploys after CI passes. |
| Postgres | Supabase (free) | Give it the session pooler URL (port 5432). The app derives the transaction pooler URL (6543) for runtime queries, since the session pooler allows only 15 clients; migrations and the seed run on start. |
| Redis | Redis Cloud (free, 30 MB) | BullMQ queues, rate limits, caches and the realtime fan-out. |

Why one container? Render's free tier allows one always-on service per workspace, and Pulse's checker must run continuously. In a paid setup the API, the worker and the demo server are separate services, as in `docker-compose.yml`, and the worker scales horizontally.

Vercel environment variables:

- `API_INTERNAL_URL`: the Render URL, where Next proxies `/api/*`.
- `NEXT_PUBLIC_REALTIME_URL`: the same URL, for the WebSocket.

Render needs `DATABASE_URL` and `REDIS_URL`; the rest is in `render.yaml`. On the public demo, `DEMO_READ_ONLY=true` stops visitors from changing the shared demo account, and email alerts go to the logs unless `RESEND_API_KEY` is set.

## Configuration

Everything is in [.env.example](.env.example) with comments. The ones you'd change for real use:

- `JWT_SECRET`: generate with `openssl rand -hex 32`
- `COOKIE_SECURE=true` behind HTTPS
- `RESEND_API_KEY` and `EMAIL_FROM` to send real email
- `TELEGRAM_BOT_TOKEN` to enable Telegram channels
- `WEBHOOK_SIGNING_SECRET`: receivers verify `X-Pulse-Signature: sha256=<hmac>`
- `SSRF_ALLOWED_HOSTS`: leave empty in production
- `WORKER_ROLES=scheduler,checks,alerts,maintenance`: split roles across processes to scale them independently

## Learn how it works

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): system design, the life of a check, schema, trade-offs, and scaling to a million monitors.
- [docs/LEARNING.md](docs/LEARNING.md): a reading order for the code, 10 hands-on exercises, 25 interview questions with answers, and resume bullets.
