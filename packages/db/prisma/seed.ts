/**
 * Seed script: creates a demo account with 8 monitors and realistic history.
 *
 *   pnpm db:seed            seed if the demo user doesn't exist yet (idempotent; used by Docker)
 *   pnpm db:seed --force    delete the demo user and everything it owns, then re-seed
 *
 * History model:
 *  - Raw check_results for the last 7 days (the retention window): every 60s for the last 24h,
 *    every 5 min before that. Hourly rollups for those days are computed from the raw rows
 *    with the same SQL the worker uses.
 *  - Hourly rollups only for days 8..90 (raw data would have been pruned by now).
 *  - A handful of past incidents per monitor, consistent with the dips in the data, plus a few
 *    one-off failed checks that did NOT become incidents (the 2-strike rule at work).
 */
import bcrypt from "bcryptjs";
import { Prisma, PrismaClient } from "@prisma/client";
import { rollupHours } from "../src/rollup";

const prisma = new PrismaClient();

const DEMO_EMAIL = "demo@pulse.dev";
const DEMO_PASSWORD = "demo1234";
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

// Deterministic PRNG so the demo looks the same every time.
function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = mulberry32(1309);
const gaussian = () => {
  const u = Math.max(rand(), 1e-9);
  const v = rand();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
};

interface IncidentSpec {
  agoMin: number; // start, minutes before now
  durationMin: number | null; // null = still open
  cause: string;
}

interface MonitorSpec {
  name: string;
  url: string;
  method?: "GET" | "HEAD";
  intervalSeconds: number;
  keyword?: string;
  expectedStatus?: string;
  baseMs: number; // typical latency
  jitter: number; // relative noise
  createdDaysAgo: number;
  incidents: IncidentSpec[];
  publicPage: boolean;
}

const flakyIncidents: IncidentSpec[] = Array.from({ length: 34 }, (_, i) => {
  const agoMin = Math.round((i + 0.4) * 2.6 * 24 * 60 + rand() * 600);
  const causes = ["HTTP 503 Service Unavailable", "Timeout after 5000ms", "ECONNRESET: connection reset by peer", "HTTP 500 Internal Server Error"];
  return { agoMin, durationMin: 2 + Math.round(rand() * 9), cause: causes[i % causes.length]! };
});

const MONITORS: MonitorSpec[] = [
  {
    name: "Flaky demo server",
    url: process.env.FLAKY_URL ?? "http://flaky:8080/health",
    intervalSeconds: 30,
    baseMs: 110,
    jitter: 0.45,
    createdDaysAgo: 90,
    incidents: flakyIncidents,
    publicPage: true,
  },
  {
    name: "Google",
    url: "https://www.google.com",
    intervalSeconds: 60,
    baseMs: 85,
    jitter: 0.2,
    createdDaysAgo: 90,
    incidents: [{ agoMin: 67 * 1440 + 200, durationMin: 4, cause: "Timeout after 10000ms" }],
    publicPage: true,
  },
  {
    name: "GitHub",
    url: "https://github.com",
    intervalSeconds: 60,
    baseMs: 160,
    jitter: 0.25,
    createdDaysAgo: 90,
    incidents: [
      { agoMin: 23 * 1440 + 430, durationMin: 14, cause: "HTTP 502 Bad Gateway" },
      { agoMin: 58 * 1440 + 90, durationMin: 37, cause: "HTTP 503 Service Unavailable" },
    ],
    publicPage: true,
  },
  {
    // A keyword check against a JSON API. (api.github.com itself rate-limits unauthenticated
    // callers to 60 requests/hour per IP, which a shared cloud IP exceeds: a false outage.)
    name: "GitHub Status API",
    url: "https://www.githubstatus.com/api/v2/status.json",
    intervalSeconds: 60,
    keyword: "indicator",
    baseMs: 140,
    jitter: 0.3,
    createdDaysAgo: 90,
    incidents: [{ agoMin: 12 * 1440 + 815, durationMin: 47, cause: "HTTP 503 Service Unavailable" }],
    publicPage: true,
  },
  {
    name: "Cloudflare",
    url: "https://www.cloudflare.com",
    method: "HEAD",
    intervalSeconds: 300,
    baseMs: 55,
    jitter: 0.2,
    createdDaysAgo: 90,
    incidents: [{ agoMin: 41 * 1440 + 1210, durationMin: 6, cause: "ECONNRESET: connection reset by peer" }],
    publicPage: false,
  },
  {
    name: "Hacker News",
    url: "https://news.ycombinator.com",
    intervalSeconds: 60,
    keyword: "Hacker News",
    baseMs: 230,
    jitter: 0.35,
    createdDaysAgo: 75,
    incidents: [
      { agoMin: 5 * 1440 + 190, durationMin: 32, cause: "Timeout after 10000ms" },
      { agoMin: 33 * 1440 + 640, durationMin: 11, cause: 'Keyword "Hacker News" not found in response' },
    ],
    publicPage: false,
  },
  {
    name: "Example.com",
    url: "https://example.com",
    intervalSeconds: 300,
    keyword: "Example Domain",
    baseMs: 120,
    jitter: 0.2,
    createdDaysAgo: 60,
    incidents: [],
    publicPage: false,
  },
  {
    // Deliberately failing: httpbin always answers 503 here. It went down ~2 days ago and the
    // incident is still open, so the dashboard shows what an ongoing outage looks like.
    name: "Legacy billing API",
    url: "https://httpbin.org/status/503",
    intervalSeconds: 60,
    baseMs: 310,
    jitter: 0.3,
    createdDaysAgo: 30,
    incidents: [
      { agoMin: 19 * 1440 + 300, durationMin: 22, cause: "HTTP 500 Internal Server Error" },
      { agoMin: 2 * 1440 + 380, durationMin: null, cause: "HTTP 503 Service Unavailable" },
    ],
    publicPage: true,
  },
];

function latency(spec: MonitorSpec, t: number): number {
  // Diurnal pattern (busier = slower in the UTC afternoon) + log-normal-ish noise + rare spikes.
  const hourOfDay = new Date(t).getUTCHours() + new Date(t).getUTCMinutes() / 60;
  const diurnal = 1 + 0.18 * Math.sin(((hourOfDay - 9) / 24) * 2 * Math.PI);
  const noise = Math.exp(gaussian() * spec.jitter * 0.6);
  const spike = rand() < 0.01 ? 2 + rand() * 4 : 1;
  return Math.max(8, Math.round(spec.baseMs * diurnal * noise * spike));
}

interface Window {
  start: number;
  end: number;
  cause: string;
}

function windows(spec: MonitorSpec, now: number): Window[] {
  return spec.incidents.map((i) => ({
    start: now - i.agoMin * MIN,
    end: i.durationMin === null ? Number.POSITIVE_INFINITY : now - i.agoMin * MIN + i.durationMin * MIN,
    cause: i.cause,
  }));
}

const statusCodeFor = (cause: string): number | null => {
  const m = /HTTP (\d{3})/.exec(cause);
  if (m) return Number(m[1]);
  if (cause.startsWith("Keyword")) return 200;
  return null;
};

/** Earlier names of demo monitors, so a config change in MONITORS reaches existing deployments. */
const RENAMED: Record<string, string> = { "GitHub REST API": "GitHub Status API" };

/**
 * On an existing deployment, bring the demo monitors' configuration in line with MONITORS
 * (URL, method, interval, keyword, expected status) without touching their history.
 */
async function syncDemoMonitors(userId: string) {
  const current = await prisma.monitor.findMany({ where: { userId }, select: { id: true, name: true, url: true } });
  for (const m of current) {
    const spec = MONITORS.find((s) => s.name === (RENAMED[m.name] ?? m.name));
    if (!spec) continue;
    const data = {
      name: spec.name,
      url: spec.url,
      method: spec.method ?? "GET",
      intervalSeconds: spec.intervalSeconds,
      expectedStatus: spec.expectedStatus ?? "200-299",
      keyword: spec.keyword ?? null,
    };
    await prisma.monitor.update({ where: { id: m.id }, data });
    if (m.url !== spec.url || m.name !== spec.name) console.log(`[seed] updated demo monitor "${m.name}" -> "${spec.name}" (${spec.url})`);
  }
}

async function main() {
  const force = process.argv.includes("--force");
  const existing = await prisma.user.findUnique({ where: { email: DEMO_EMAIL } });
  if (existing && !force) {
    await syncDemoMonitors(existing.id);
    console.log(`[seed] demo user already exists, history kept (use --force to re-seed)`);
    return;
  }
  if (existing) {
    await prisma.user.delete({ where: { id: existing.id } });
    console.log("[seed] removed existing demo user");
  }

  const now = Date.now();
  const user = await prisma.user.create({
    data: {
      email: DEMO_EMAIL,
      name: "Demo User",
      passwordHash: await bcrypt.hash(DEMO_PASSWORD, 10),
      alertChannels: {
        create: [{ type: "EMAIL", name: "Demo inbox", config: { email: DEMO_EMAIL } }],
      },
    },
  });

  const publicMonitorIds: string[] = [];

  for (const spec of MONITORS) {
    const createdAt = now - spec.createdDaysAgo * DAY;
    const wins = windows(spec, now).filter((w) => w.end > createdAt);
    const inWindow = (t: number) => wins.find((w) => t >= w.start && t < w.end);

    const monitor = await prisma.monitor.create({
      data: {
        userId: user.id,
        name: spec.name,
        url: spec.url,
        method: spec.method ?? "GET",
        intervalSeconds: spec.intervalSeconds,
        timeoutMs: spec.intervalSeconds === 30 ? 5000 : 10000,
        expectedStatus: spec.expectedStatus ?? "200-299",
        keyword: spec.keyword ?? null,
        createdAt: new Date(createdAt),
        // Spread first live checks over a few seconds so they don't all fire at once.
        nextCheckAt: new Date(now + Math.round(rand() * 5000)),
      },
    });
    if (spec.publicPage) publicMonitorIds.push(monitor.id);

    // ── Raw checks for the last 7 days ────────────────────────────────────
    const rows: Prisma.CheckResultCreateManyInput[] = [];
    const rawStart = Math.max(createdAt, now - 7 * DAY);
    let t = rawStart;
    while (t < now) {
      const recent = now - t < DAY;
      const step = recent ? Math.max(spec.intervalSeconds, 60) * 1000 : Math.max(spec.intervalSeconds, 300) * 1000;
      const w = inWindow(t);
      const blip = !w && rand() < 0.0015; // single failure, absorbed by the 2-strike rule
      if (w || blip) {
        const cause = w?.cause ?? "Timeout after 10000ms";
        const timeout = cause.startsWith("Timeout");
        rows.push({
          monitorId: monitor.id,
          checkedAt: new Date(t),
          ok: false,
          statusCode: statusCodeFor(cause),
          responseTimeMs: timeout ? (spec.intervalSeconds === 30 ? 5000 : 10000) : latency(spec, t),
          error: cause,
        });
      } else {
        rows.push({
          monitorId: monitor.id,
          checkedAt: new Date(t),
          ok: true,
          statusCode: 200,
          responseTimeMs: latency(spec, t),
          error: null,
        });
      }
      t += step;
    }
    for (let i = 0; i < rows.length; i += 5000) {
      await prisma.checkResult.createMany({ data: rows.slice(i, i + 5000) });
    }

    // ── Synthetic hourly rollups for days 8..90 ──────────────────────────
    const hourly: Prisma.HourlyStatCreateManyInput[] = [];
    const firstHour = Math.ceil(createdAt / HOUR) * HOUR;
    const lastSyntheticHour = Math.floor(rawStart / HOUR) * HOUR; // raw-derived rollups cover the rest
    const perHour = Math.round(3600 / spec.intervalSeconds);
    for (let h = firstHour; h < lastSyntheticHour; h += HOUR) {
      let downMs = 0;
      for (const w of wins) {
        const overlap = Math.min(h + HOUR, w.end) - Math.max(h, w.start);
        if (overlap > 0) downMs += overlap;
      }
      const failed = Math.min(perHour, Math.round((downMs / HOUR) * perHour)) + (rand() < 0.03 ? 1 : 0);
      const up = Math.max(0, perHour - Math.min(failed, perHour));
      const avg = latency(spec, h + HOUR / 2);
      hourly.push({
        monitorId: monitor.id,
        hour: new Date(h),
        totalChecks: perHour,
        upChecks: up,
        avgResponseMs: up > 0 ? avg : null,
        p95ResponseMs: up > 0 ? Math.round(avg * (1.5 + rand() * 0.6)) : null,
        minResponseMs: up > 0 ? Math.round(avg * 0.6) : null,
        maxResponseMs: up > 0 ? Math.round(avg * (2.2 + rand() * 2)) : null,
      });
    }
    for (let i = 0; i < hourly.length; i += 5000) {
      await prisma.hourlyStat.createMany({ data: hourly.slice(i, i + 5000) });
    }

    // ── Incidents ─────────────────────────────────────────────────────────
    for (const w of wins) {
      await prisma.incident.create({
        data: {
          monitorId: monitor.id,
          cause: w.cause,
          startedAt: new Date(w.start),
          resolvedAt: Number.isFinite(w.end) ? new Date(w.end) : null,
        },
      });
    }

    // Current state mirrors the most recent raw check.
    const last = rows[rows.length - 1];
    const lastTwoFailed = rows.slice(-2).every((r) => !r.ok);
    await prisma.monitor.update({
      where: { id: monitor.id },
      data: {
        status: lastTwoFailed ? "DOWN" : "UP",
        consecutiveFailures: lastTwoFailed ? 2 : 0,
        lastCheckedAt: last?.checkedAt ?? null,
        lastResponseTimeMs: last?.responseTimeMs ?? null,
        lastStatusCode: last?.statusCode ?? null,
        lastError: last?.error ?? null,
      },
    });
    console.log(`[seed] ${spec.name.padEnd(22)} ${rows.length} raw checks, ${hourly.length} synthetic hours, ${wins.length} incidents`);
  }

  // Raw-derived hourly rollups for the last 7 days, using the production rollup SQL.
  await rollupHours(prisma, new Date(now - 7 * DAY - HOUR), new Date(now));

  await prisma.statusPage.create({
    data: {
      userId: user.id,
      slug: "demo",
      title: "Pulse Demo Status",
      description: "Live status of the services monitored by the Pulse demo account.",
      monitors: { create: publicMonitorIds.map((monitorId, position) => ({ monitorId, position })) },
    },
  });

  console.log(`[seed] done. Log in as ${DEMO_EMAIL} / ${DEMO_PASSWORD}; public page at /status/demo`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
