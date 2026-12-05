import type { Job, Queue } from "bullmq";
import { pruneCheckResults, rollupHours, type PrismaClient } from "@pulse/db";
import { RAW_RETENTION_DAYS } from "@pulse/shared";
import { sweepOutbox } from "./alerts/outbox";
import type { Logger } from "./logger";

/**
 * Periodic jobs, registered as BullMQ Job Schedulers. A scheduler with a fixed id exists once in
 * Redis no matter how many worker processes call upsertJobScheduler, so each tick runs exactly
 * once across the whole fleet (unlike a setInterval in every process).
 */
export async function registerMaintenanceJobs(queue: Queue) {
  await queue.upsertJobScheduler("rollup", { every: 60_000 }, { name: "rollup", opts: { removeOnComplete: 100, removeOnFail: 100 } });
  await queue.upsertJobScheduler("retention", { every: 3_600_000 }, { name: "retention", opts: { removeOnComplete: 50, removeOnFail: 50 } });
  await queue.upsertJobScheduler("outbox", { every: 30_000 }, { name: "outbox", opts: { removeOnComplete: 100, removeOnFail: 100 } });
}

export function createMaintenanceProcessor(prisma: PrismaClient, alertQueue: Queue, log: Logger) {
  return async function processMaintenance(job: Job) {
    switch (job.name) {
      case "rollup": {
        // Recompute the current and previous two hours (late results can land in a past hour).
        const now = new Date();
        const rows = await rollupHours(prisma, new Date(now.getTime() - 2 * 3_600_000), now);
        return { rows };
      }
      case "retention": {
        const cutoff = new Date(Date.now() - RAW_RETENTION_DAYS * 86_400_000);
        const deleted = await pruneCheckResults(prisma, cutoff);
        const tokens = await prisma.refreshToken.deleteMany({ where: { expiresAt: { lt: new Date() } } });
        log.info({ deleted, expiredTokens: tokens.count }, "retention: pruned raw checks");
        return { deleted };
      }
      case "outbox": {
        const requeued = await sweepOutbox(prisma, alertQueue);
        if (requeued) log.warn({ requeued }, "outbox: re-enqueued stuck alert deliveries");
        return { requeued };
      }
      default:
        log.warn({ name: job.name }, "unknown maintenance job");
    }
  };
}
