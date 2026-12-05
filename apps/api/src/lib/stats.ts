/**
 * Read-side analytics. Rule of thumb:
 *   - last 24h  -> raw check_results (exact, small: one day per monitor)
 *   - 7d / 30d / 90d -> hourly_stats rollups (pre-aggregated, cheap to scan)
 */
import { Prisma, type PrismaClient } from "@pulse/db";
import type { DailyBar, MonitorStatsDTO, OverviewDTO, Range, SeriesPoint } from "@pulse/shared";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

const pct = (up: number, total: number) => (total > 0 ? (up / total) * 100 : null);
const round = (n: number | null) => (n === null ? null : Math.round(n));

/** Uptime over the last 24h + the last 30 response times, for every monitor in `ids`. */
export async function listExtras(prisma: PrismaClient, ids: string[]) {
  const out = new Map<string, { uptime24h: number | null; sparkline: Array<number | null> }>();
  if (ids.length === 0) return out;
  for (const id of ids) out.set(id, { uptime24h: null, sparkline: [] });

  const since = new Date(Date.now() - DAY);
  const uptimeRows = await prisma.$queryRaw<Array<{ monitor_id: string; total: number; up: number }>>`
    SELECT monitor_id, sum(total_checks)::int AS total, sum(up_checks)::int AS up
    FROM hourly_stats
    WHERE monitor_id = ANY(${ids}) AND hour >= ${new Date(Math.floor(since.getTime() / HOUR) * HOUR)}
    GROUP BY monitor_id
  `;
  for (const r of uptimeRows) out.get(r.monitor_id)!.uptime24h = pct(r.up, r.total);

  // LATERAL + LIMIT walks the (monitor_id, checked_at DESC) index: 30 rows per monitor, no sort.
  const spark = await prisma.$queryRaw<Array<{ monitor_id: string; ms: number | null; ok: boolean }>>`
    SELECT m.id AS monitor_id, c.response_time_ms AS ms, c.ok
    FROM unnest(${ids}::text[]) AS m(id)
    CROSS JOIN LATERAL (
      SELECT response_time_ms, ok, checked_at FROM check_results
      WHERE monitor_id = m.id ORDER BY checked_at DESC LIMIT 30
    ) c
    ORDER BY m.id, c.checked_at ASC
  `;
  for (const r of spark) out.get(r.monitor_id)!.sparkline.push(r.ok ? r.ms : null);
  return out;
}

export async function monitorStats(prisma: PrismaClient, monitorId: string, range: Range): Promise<MonitorStatsDTO> {
  const now = Date.now();

  if (range === "24h") {
    const from = new Date(now - DAY);
    const [summary] = await prisma.$queryRaw<
      Array<{ total: number; up: number; avg: number | null; p95: number | null }>
    >`
      SELECT count(*)::int AS total,
             (count(*) FILTER (WHERE ok))::int AS up,
             (avg(response_time_ms) FILTER (WHERE ok))::float8 AS avg,
             (percentile_cont(0.95) WITHIN GROUP (ORDER BY response_time_ms) FILTER (WHERE ok))::float8 AS p95
      FROM check_results WHERE monitor_id = ${monitorId} AND checked_at >= ${from}
    `;
    const rows = await prisma.$queryRaw<
      Array<{ t: Date; total: number; up: number; avg: number | null; p95: number | null }>
    >`
      SELECT date_bin('5 minutes', checked_at, TIMESTAMPTZ '2000-01-01 00:00:00+00') AS t,
             count(*)::int AS total,
             (count(*) FILTER (WHERE ok))::int AS up,
             (avg(response_time_ms) FILTER (WHERE ok))::float8 AS avg,
             (percentile_cont(0.95) WITHIN GROUP (ORDER BY response_time_ms) FILTER (WHERE ok))::float8 AS p95
      FROM check_results WHERE monitor_id = ${monitorId} AND checked_at >= ${from}
      GROUP BY 1 ORDER BY 1
    `;
    return {
      range,
      uptime: pct(summary?.up ?? 0, summary?.total ?? 0),
      avgResponseMs: round(summary?.avg ?? null),
      p95ResponseMs: round(summary?.p95 ?? null),
      totalChecks: summary?.total ?? 0,
      series: rows.map(toPoint),
    };
  }

  const days = range === "7d" ? 7 : 30;
  const bucket = range === "7d" ? "1 hour" : "4 hours";
  const from = new Date(Math.floor((now - days * DAY) / HOUR) * HOUR);
  // Percentiles can't be averaged exactly. We approximate a bucket's p95 with the
  // success-weighted mean of its hourly p95s. (A t-digest/HDR sketch per hour would be exact-ish.)
  const rows = await prisma.$queryRaw<
    Array<{ t: Date; total: number; up: number; avg: number | null; p95: number | null }>
  >`
    SELECT date_bin(${Prisma.raw(`'${bucket}'`)}::interval, hour, TIMESTAMPTZ '2000-01-01 00:00:00+00') AS t,
           sum(total_checks)::int AS total,
           sum(up_checks)::int AS up,
           (sum(avg_response_ms * up_checks) / nullif(sum(up_checks) FILTER (WHERE avg_response_ms IS NOT NULL), 0))::float8 AS avg,
           (sum(p95_response_ms * up_checks) / nullif(sum(up_checks) FILTER (WHERE p95_response_ms IS NOT NULL), 0))::float8 AS p95
    FROM hourly_stats WHERE monitor_id = ${monitorId} AND hour >= ${from}
    GROUP BY 1 ORDER BY 1
  `;
  let total = 0;
  let up = 0;
  let avgNum = 0;
  let p95Num = 0;
  let weight = 0;
  for (const r of rows) {
    total += r.total;
    up += r.up;
    if (r.avg !== null && r.p95 !== null && r.up > 0) {
      avgNum += r.avg * r.up;
      p95Num += r.p95 * r.up;
      weight += r.up;
    }
  }
  return {
    range,
    uptime: pct(up, total),
    avgResponseMs: weight ? Math.round(avgNum / weight) : null,
    p95ResponseMs: weight ? Math.round(p95Num / weight) : null,
    totalChecks: total,
    series: rows.map(toPoint),
  };
}

function toPoint(r: { t: Date; total: number; up: number; avg: number | null; p95: number | null }): SeriesPoint {
  return { t: r.t.toISOString(), avg: round(r.avg), p95: round(r.p95), uptime: pct(r.up, r.total) };
}

const dayKey = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/**
 * Per-day uptime bars (the "90 green bars" on status pages) for many monitors at once.
 * Uptime comes from hourly rollups; incident counts/downtime come from the incidents table,
 * clipped to each UTC day.
 */
export async function dailyBars(prisma: PrismaClient, ids: string[], days = 90): Promise<Map<string, DailyBar[]>> {
  const out = new Map<string, DailyBar[]>();
  if (ids.length === 0) return out;
  const todayStart = Math.floor(Date.now() / DAY) * DAY;
  const from = todayStart - (days - 1) * DAY;

  const rows = await prisma.$queryRaw<Array<{ monitor_id: string; d: string; total: number; up: number }>>`
    SELECT monitor_id,
           to_char(date_trunc('day', hour AT TIME ZONE 'UTC'), 'YYYY-MM-DD') AS d,
           sum(total_checks)::int AS total,
           sum(up_checks)::int AS up
    FROM hourly_stats
    WHERE monitor_id = ANY(${ids}) AND hour >= ${new Date(from)}
    GROUP BY 1, 2
  `;
  const incidents = await prisma.incident.findMany({
    where: {
      monitorId: { in: ids },
      startedAt: { lt: new Date(todayStart + DAY) },
      OR: [{ resolvedAt: null }, { resolvedAt: { gt: new Date(from) } }],
    },
    select: { monitorId: true, startedAt: true, resolvedAt: true },
  });

  const now = Date.now();
  for (const id of ids) {
    const bars: DailyBar[] = [];
    for (let d = from; d <= todayStart; d += DAY) {
      bars.push({ date: dayKey(d), uptime: null, totalChecks: 0, incidents: 0, downtimeSeconds: 0 });
    }
    out.set(id, bars);
  }
  const index = (id: string, key: string) => out.get(id)?.find((b) => b.date === key);

  for (const r of rows) {
    const bar = index(r.monitor_id, r.d);
    if (bar) {
      bar.totalChecks = r.total;
      bar.uptime = pct(r.up, r.total);
    }
  }
  for (const inc of incidents) {
    const start = inc.startedAt.getTime();
    const end = inc.resolvedAt?.getTime() ?? now;
    // Count the incident once, on the first visible day; spread its downtime over every day it touched.
    const firstDay = Math.max(from, Math.floor(start / DAY) * DAY);
    for (let d = firstDay; d < end && d <= todayStart; d += DAY) {
      const bar = index(inc.monitorId, dayKey(d));
      if (!bar) continue;
      if (d === firstDay) bar.incidents += 1;
      const overlap = Math.min(end, d + DAY) - Math.max(start, d);
      if (overlap > 0) bar.downtimeSeconds += Math.round(overlap / 1000);
    }
  }
  return out;
}

export async function overview(prisma: PrismaClient, userId: string): Promise<OverviewDTO> {
  const counts = await prisma.monitor.groupBy({ by: ["status"], where: { userId }, _count: true });
  const by = (s: string) => counts.find((c) => c.status === s)?._count ?? 0;
  const total = counts.reduce((n, c) => n + c._count, 0);

  const since = new Date(Math.floor((Date.now() - DAY) / HOUR) * HOUR);
  const [agg] = await prisma.$queryRaw<Array<{ total: number | null; up: number | null; avg: number | null }>>`
    SELECT sum(h.total_checks)::int AS total, sum(h.up_checks)::int AS up,
           (sum(h.avg_response_ms * h.up_checks) / nullif(sum(h.up_checks) FILTER (WHERE h.avg_response_ms IS NOT NULL), 0))::float8 AS avg
    FROM hourly_stats h JOIN monitors m ON m.id = h.monitor_id
    WHERE m.user_id = ${userId} AND h.hour >= ${since}
  `;
  const openIncidents = await prisma.incident.count({ where: { resolvedAt: null, monitor: { userId } } });
  return {
    total,
    up: by("UP"),
    down: by("DOWN"),
    paused: by("PAUSED"),
    pending: by("PENDING"),
    uptime24h: pct(agg?.up ?? 0, agg?.total ?? 0),
    openIncidents,
    avgResponseMs24h: round(agg?.avg ?? null),
  };
}
