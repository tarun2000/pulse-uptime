import { Queue } from "bullmq";
import { Redis } from "ioredis";
import { PrismaClient } from "@pulse/db";
import { QUEUE_NAMES } from "@pulse/shared";
import { buildApp } from "../src/app";
import { loadEnv } from "../src/env";

export const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL ?? "postgresql://pulse:pulse@localhost:5432/pulse_test";
export const TEST_REDIS_URL = process.env.TEST_REDIS_URL ?? "redis://localhost:6379/1";

export async function createTestApp(overrides: Record<string, string> = {}) {
  const env = loadEnv({
    NODE_ENV: "test",
    DATABASE_URL: TEST_DATABASE_URL,
    REDIS_URL: TEST_REDIS_URL,
    JWT_SECRET: "test-secret-test-secret-test-secret",
    APP_URL: "http://localhost:3000",
    SSRF_ALLOWED_HOSTS: "flaky",
    AUTH_RATE_LIMIT_MAX: "1000",
    RATE_LIMIT_MAX: "10000",
    ...overrides,
  });
  const prisma = new PrismaClient({ datasourceUrl: TEST_DATABASE_URL });
  const redis = new Redis(TEST_REDIS_URL, { maxRetriesPerRequest: null });
  const alertQueue = new Queue(QUEUE_NAMES.alerts, { connection: redis, prefix: "pulse-test" });
  const app = await buildApp({ env, prisma, redis, alertQueue });
  await app.ready();
  return {
    app,
    prisma,
    redis,
    alertQueue,
    async close() {
      await app.close();
      await alertQueue.obliterate({ force: true }).catch(() => undefined);
      await alertQueue.close();
      await redis.quit();
      await prisma.$disconnect();
    },
  };
}

export type TestApp = Awaited<ReturnType<typeof createTestApp>>;

let counter = 0;
export const uniqueEmail = () => `user${Date.now()}${counter++}@test.pulse.dev`;

/** Sign up a fresh user and return cookies to send on later requests. */
export async function signup(t: TestApp, email = uniqueEmail()) {
  const res = await t.app.inject({
    method: "POST",
    url: "/auth/signup",
    payload: { name: "Test", email, password: "correct-horse" },
  });
  if (res.statusCode !== 201) throw new Error(`signup failed: ${res.body}`);
  const cookies = Object.fromEntries(res.cookies.map((c) => [c.name, c.value]));
  return { email, cookies, user: res.json().user as { id: string } };
}

export async function resetDb(prisma: PrismaClient) {
  await prisma.$executeRawUnsafe(
    `TRUNCATE users, monitors, check_results, hourly_stats, incidents, alert_channels, alert_deliveries, status_pages, status_page_monitors, refresh_tokens CASCADE`,
  );
}
