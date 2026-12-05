import { Queue } from "bullmq";
import { Redis } from "ioredis";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { checkJobId, claimDueMonitors, enqueueChecks } from "../src/scheduler";
import { createUserWithMonitor, prisma, resetDb, TEST_REDIS_URL } from "./db";

const redis = new Redis(TEST_REDIS_URL, { maxRetriesPerRequest: null });
const queue = new Queue("checks", { connection: redis, prefix: "pulse-test-sched" });

beforeAll(async () => queue.obliterate({ force: true }));
beforeEach(async () => {
  await resetDb();
  await queue.obliterate({ force: true });
});
afterAll(async () => {
  await queue.obliterate({ force: true });
  await queue.close();
  await redis.quit();
  await prisma.$disconnect();
});

describe("scheduler", () => {
  it("claims only due, active monitors and advances next_check_at by the interval", async () => {
    const slot = new Date(Date.now() - 5_000);
    const { monitor: due } = await createUserWithMonitor({ intervalSeconds: 60, nextCheckAt: slot });
    await createUserWithMonitor({ nextCheckAt: new Date(Date.now() + 60_000) }); // not yet due
    await createUserWithMonitor({ nextCheckAt: slot, isPaused: true }); // paused

    const claimed = await claimDueMonitors(prisma);
    expect(claimed.map((c) => c.id)).toEqual([due.id]);
    expect(claimed[0]!.scheduledAt.getTime()).toBe(slot.getTime());
    const after = await prisma.monitor.findUniqueOrThrow({ where: { id: due.id } });
    expect(after.nextCheckAt.getTime()).toBe(slot.getTime() + 60_000); // slot + interval: no drift
    expect(await claimDueMonitors(prisma)).toEqual([]);
  });

  it("does not schedule a catch-up burst after downtime", async () => {
    const { monitor } = await createUserWithMonitor({ intervalSeconds: 30, nextCheckAt: new Date(Date.now() - 3_600_000) });
    await claimDueMonitors(prisma);
    const after = await prisma.monitor.findUniqueOrThrow({ where: { id: monitor.id } });
    expect(after.nextCheckAt.getTime()).toBeGreaterThan(Date.now() + 25_000);
  });

  it("concurrent schedulers never claim the same monitor twice (SKIP LOCKED)", async () => {
    const ids = new Set<string>();
    for (let i = 0; i < 40; i++) ids.add((await createUserWithMonitor({ nextCheckAt: new Date(Date.now() - 1000) })).monitor.id);
    const batches = await Promise.all(Array.from({ length: 6 }, () => claimDueMonitors(prisma, 10)));
    const claimed = batches.flat().map((c) => c.id);
    expect(new Set(claimed).size).toBe(claimed.length); // no duplicates
    // Drain whatever is left and make sure every monitor was claimed exactly once overall.
    for (;;) {
      const more = await claimDueMonitors(prisma, 10);
      if (!more.length) break;
      claimed.push(...more.map((c) => c.id));
    }
    expect(claimed.sort()).toEqual([...ids].sort());
  });

  it("BullMQ job ids dedupe a slot that is enqueued twice", async () => {
    const due = [{ id: "mon1", scheduledAt: new Date(1_700_000_000_000) }];
    await enqueueChecks(queue, due);
    await enqueueChecks(queue, due);
    expect(await queue.getJobCountByTypes("waiting", "delayed", "active")).toBe(1);
    expect((await queue.getJob(checkJobId("mon1", due[0]!.scheduledAt)))?.data.monitorId).toBe("mon1");
  });
});
