import type { Queue } from "bullmq";
import type { PrismaClient } from "@pulse/db";
import type { Logger } from "./logger";

export interface DueMonitor {
  id: string;
  scheduledAt: Date;
}

export interface CheckJobData {
  monitorId: string;
  scheduledAt: string;
}

/**
 * Atomically claim monitors that are due and push their next_check_at forward.
 *
 * FOR UPDATE SKIP LOCKED is what makes it safe to run this in many processes at once:
 * rows another scheduler is currently claiming are skipped instead of waited on, so every
 * due monitor is claimed by exactly one scheduler per period.
 *
 * Next run = previous slot + interval (no drift). If we fell behind (e.g. workers were down),
 * we skip the missed slots and schedule from now, instead of firing a burst of catch-up checks.
 */
export async function claimDueMonitors(prisma: PrismaClient, limit = 500): Promise<DueMonitor[]> {
  const rows = await prisma.$queryRaw<Array<{ id: string; scheduled_at: Date }>>`
    WITH due AS (
      SELECT id, next_check_at
      FROM monitors
      WHERE is_paused = false AND next_check_at <= now()
      ORDER BY next_check_at
      LIMIT ${limit}
      FOR UPDATE SKIP LOCKED
    )
    UPDATE monitors m
    SET next_check_at = CASE
      WHEN due.next_check_at + make_interval(secs => m.interval_seconds) <= now()
        THEN now() + make_interval(secs => m.interval_seconds)
      ELSE due.next_check_at + make_interval(secs => m.interval_seconds)
    END
    FROM due
    WHERE m.id = due.id
    RETURNING m.id, due.next_check_at AS scheduled_at
  `;
  return rows.map((r) => ({ id: r.id, scheduledAt: r.scheduled_at }));
}

/** Job id = monitor + slot. Even if two schedulers somehow claimed the same slot, BullMQ keeps one job. */
export const checkJobId = (monitorId: string, scheduledAt: Date) => `check_${monitorId}_${scheduledAt.getTime()}`;

export async function enqueueChecks(queue: Queue, due: DueMonitor[]) {
  if (due.length === 0) return;
  await queue.addBulk(
    due.map((d) => ({
      name: "check",
      data: { monitorId: d.id, scheduledAt: d.scheduledAt.toISOString() } satisfies CheckJobData,
      opts: {
        jobId: checkJobId(d.id, d.scheduledAt),
        // A check that can't run is just a missed data point; the next slot will run anyway.
        attempts: 1,
        removeOnComplete: { age: 3600, count: 5000 },
        removeOnFail: { age: 86_400, count: 5000 },
      },
    })),
  );
}

export function startScheduler(prisma: PrismaClient, queue: Queue, tickMs: number, log: Logger) {
  let stopped = false;
  let timer: NodeJS.Timeout | undefined;
  let running: Promise<void> = Promise.resolve();

  const tick = async () => {
    try {
      // Drain in batches: if there's a backlog, keep claiming until a partial batch comes back.
      for (let i = 0; i < 20 && !stopped; i++) {
        const due = await claimDueMonitors(prisma, 500);
        await enqueueChecks(queue, due);
        if (due.length) log.debug({ count: due.length }, "scheduler: enqueued checks");
        if (due.length < 500) break;
      }
    } catch (err) {
      log.error({ err }, "scheduler tick failed");
    }
  };

  const loop = () => {
    if (stopped) return;
    running = tick().finally(() => {
      if (!stopped) timer = setTimeout(loop, tickMs);
    });
  };
  loop();
  log.info({ tickMs }, "scheduler started");

  return async () => {
    stopped = true;
    if (timer) clearTimeout(timer);
    await running;
  };
}
