import { PrismaClient } from "@pulse/db";

export const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL ?? "postgresql://pulse:pulse@localhost:5432/pulse_test";
export const TEST_REDIS_URL = process.env.TEST_REDIS_URL ?? "redis://localhost:6379/1";

export const prisma = new PrismaClient({ datasourceUrl: TEST_DATABASE_URL });

export async function resetDb() {
  await prisma.$executeRawUnsafe(
    `TRUNCATE users, monitors, check_results, hourly_stats, incidents, alert_channels, alert_deliveries, status_pages, status_page_monitors, refresh_tokens CASCADE`,
  );
}

let n = 0;
export async function createUserWithMonitor(monitor: Partial<{ intervalSeconds: number; nextCheckAt: Date; isPaused: boolean }> = {}) {
  const user = await prisma.user.create({
    data: {
      email: `w${Date.now()}${n++}@test.pulse.dev`,
      name: "W",
      passwordHash: "x",
      alertChannels: {
        create: [
          { type: "EMAIL", name: "mail", config: { email: "ops@test.pulse.dev" } },
          { type: "WEBHOOK", name: "hook", config: { url: "https://hooks.example.com/pulse" } },
        ],
      },
    },
  });
  const m = await prisma.monitor.create({
    data: { userId: user.id, name: "API", url: "https://api.example.com", status: "UP", ...monitor },
  });
  return { user, monitor: m };
}
