import type { Queue } from "bullmq";
import type { Redis } from "ioredis";
import type { PrismaClient } from "@pulse/db";
import type { Env } from "./env";

/** Everything route handlers need. Passed explicitly so tests can build an app with their own deps. */
export interface AppContext {
  env: Env;
  prisma: PrismaClient;
  redis: Redis;
  alertQueue: Queue;
}
