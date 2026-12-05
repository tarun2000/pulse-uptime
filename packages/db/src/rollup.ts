import type { PrismaClient } from "@prisma/client";

const HOUR = 3_600_000;

export function floorToHour(d: Date): Date {
  return new Date(Math.floor(d.getTime() / HOUR) * HOUR);
}

/**
 * Recompute hourly_stats for every hour in [from, to) from raw check_results.
 *
 * Idempotent by construction: each hour is recomputed from scratch and UPSERTed, so running it
 * twice (or concurrently from two workers) gives the same answer. Never run it for hours older
 * than the raw-data retention window, or you'd overwrite good aggregates with partial data.
 *
 * Latency stats only count successful checks: a 10s timeout is an outage, not "slow".
 */
export async function rollupHours(prisma: PrismaClient, from: Date, to: Date): Promise<number> {
  const start = floorToHour(from);
  const end = floorToHour(new Date(to.getTime() + HOUR - 1));
  return prisma.$executeRaw`
    INSERT INTO hourly_stats (
      monitor_id, hour, total_checks, up_checks,
      avg_response_ms, p95_response_ms, min_response_ms, max_response_ms, updated_at
    )
    SELECT
      monitor_id,
      date_trunc('hour', checked_at) AS hour,
      count(*)::int,
      (count(*) FILTER (WHERE ok))::int,
      avg(response_time_ms) FILTER (WHERE ok),
      percentile_cont(0.95) WITHIN GROUP (ORDER BY response_time_ms) FILTER (WHERE ok),
      min(response_time_ms) FILTER (WHERE ok),
      max(response_time_ms) FILTER (WHERE ok),
      now()
    FROM check_results
    WHERE checked_at >= ${start} AND checked_at < ${end}
    GROUP BY monitor_id, date_trunc('hour', checked_at)
    ON CONFLICT (monitor_id, hour) DO UPDATE SET
      total_checks    = EXCLUDED.total_checks,
      up_checks       = EXCLUDED.up_checks,
      avg_response_ms = EXCLUDED.avg_response_ms,
      p95_response_ms = EXCLUDED.p95_response_ms,
      min_response_ms = EXCLUDED.min_response_ms,
      max_response_ms = EXCLUDED.max_response_ms,
      updated_at      = now()
  `;
}

/**
 * Delete raw check results older than `olderThan`, in batches so we never hold a huge lock
 * or bloat WAL with one giant DELETE. Returns the number of rows deleted.
 */
export async function pruneCheckResults(
  prisma: PrismaClient,
  olderThan: Date,
  batchSize = 10_000,
): Promise<number> {
  let total = 0;
  for (;;) {
    const deleted = await prisma.$executeRaw`
      DELETE FROM check_results
      WHERE id IN (
        SELECT id FROM check_results WHERE checked_at < ${olderThan} LIMIT ${batchSize}
      )
    `;
    total += deleted;
    if (deleted < batchSize) return total;
  }
}
