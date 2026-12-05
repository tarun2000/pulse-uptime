import { Queue, Worker } from "bullmq";
import { Redis } from "ioredis";
import { prisma } from "@pulse/db";
import { QUEUE_NAMES } from "@pulse/shared";
import { deliver, prismaDeliveryStore } from "./alerts/dispatcher";
import { createEmailSender } from "./alerts/senders/email";
import { createTelegramSender } from "./alerts/senders/telegram";
import { createWebhookSender } from "./alerts/senders/webhook";
import { createCheckProcessor } from "./check/processor";
import { loadEnv } from "./env";
import { logger as log } from "./logger";
import { createMaintenanceProcessor, registerMaintenanceJobs } from "./maintenance";
import { startScheduler } from "./scheduler";

async function main() {
  const env = loadEnv();
  // BullMQ requires maxRetriesPerRequest: null on connections used by Workers (blocking commands).
  const connection = new Redis(env.REDIS_URL, { maxRetriesPerRequest: null });
  const checkQueue = new Queue(QUEUE_NAMES.checks, { connection });
  const alertQueue = new Queue(QUEUE_NAMES.alerts, { connection });
  const maintenanceQueue = new Queue(QUEUE_NAMES.maintenance, { connection });

  const roles = new Set(env.WORKER_ROLES);
  const closers: Array<() => Promise<unknown>> = [];

  if (roles.has("scheduler")) {
    closers.push(startScheduler(prisma, checkQueue, env.SCHEDULER_TICK_MS, log));
  }

  if (roles.has("checks")) {
    const worker = new Worker(QUEUE_NAMES.checks, createCheckProcessor({ env, prisma, redis: connection, alertQueue, log }), {
      connection: connection.duplicate(),
      concurrency: env.CHECK_CONCURRENCY,
    });
    worker.on("failed", (job, err) => log.error({ jobId: job?.id, err: err.message }, "check job failed"));
    closers.push(() => worker.close());
    log.info({ concurrency: env.CHECK_CONCURRENCY }, "check worker started");
  }

  if (roles.has("alerts")) {
    const store = prismaDeliveryStore(prisma);
    const senders = { EMAIL: createEmailSender(env, log), TELEGRAM: createTelegramSender(env), WEBHOOK: createWebhookSender(env) };
    const worker = new Worker<{ deliveryId: string }>(
      QUEUE_NAMES.alerts,
      async (job) => {
        const result = await deliver(store, senders, job.data.deliveryId);
        log.info({ deliveryId: job.data.deliveryId, result, attempt: job.attemptsMade + 1 }, "alert delivery");
        return result;
      },
      { connection: connection.duplicate(), concurrency: 10 },
    );
    worker.on("failed", (job, err) =>
      log.warn({ deliveryId: job?.data.deliveryId, attempt: job?.attemptsMade, err: err.message }, "alert delivery failed (will retry if attempts remain)"),
    );
    closers.push(() => worker.close());
    log.info("alert worker started");
  }

  if (roles.has("maintenance")) {
    await registerMaintenanceJobs(maintenanceQueue);
    const worker = new Worker(QUEUE_NAMES.maintenance, createMaintenanceProcessor(prisma, alertQueue, log), {
      connection: connection.duplicate(),
      concurrency: 1,
    });
    worker.on("failed", (job, err) => log.error({ job: job?.name, err: err.message }, "maintenance job failed"));
    closers.push(() => worker.close());
    log.info("maintenance worker started");
  }

  log.info({ roles: [...roles] }, "pulse worker running");

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    log.info({ signal }, "shutting down: finishing in-flight jobs");
    // Close in reverse order: stop producing work before closing consumers.
    for (const close of closers.reverse()) await close().catch((err) => log.error({ err }, "close failed"));
    await Promise.all([checkQueue.close(), alertQueue.close(), maintenanceQueue.close()]);
    await connection.quit();
    await prisma.$disconnect();
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

main().catch((err) => {
  log.fatal({ err }, "worker failed to start");
  process.exit(1);
});
