import { Queue } from "bullmq";
import { Redis } from "ioredis";
import { prisma } from "@pulse/db";
import { QUEUE_NAMES } from "@pulse/shared";
import { buildApp } from "./app";
import { loadEnv } from "./env";
import { attachRealtime } from "./realtime";

async function main() {
  const env = loadEnv();
  const redis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: null });
  const alertQueue = new Queue(QUEUE_NAMES.alerts, { connection: redis });

  const app = await buildApp({ env, prisma, redis, alertQueue });
  const realtime = attachRealtime(app.server, env, redis, prisma, app.log);

  await app.listen({ port: env.PORT, host: env.HOST });

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    app.log.info({ signal }, "shutting down");
    await realtime.close();
    await app.close();
    await alertQueue.close();
    await redis.quit();
    await prisma.$disconnect();
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
