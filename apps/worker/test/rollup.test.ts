import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { pruneCheckResults, rollupHours } from "@pulse/db";
import { createUserWithMonitor, prisma, resetDb } from "./db";

beforeEach(resetDb);
afterAll(() => prisma.$disconnect());

const HOUR = 3_600_000;

describe("hourly rollups", () => {
  it("aggregates raw checks per hour and is idempotent", async () => {
    const { monitor } = await createUserWithMonitor();
    const hour = Math.floor(Date.now() / HOUR) * HOUR - 2 * HOUR;
    // 20 checks in hour H: 18 ok with latencies 100..270, 2 failures (timeouts, must not skew latency)
    const rows = Array.from({ length: 20 }, (_, i) => ({
      monitorId: monitor.id,
      checkedAt: new Date(hour + i * 60_000),
      ok: i < 18,
      statusCode: i < 18 ? 200 : null,
      responseTimeMs: i < 18 ? 100 + i * 10 : 10_000,
      error: i < 18 ? null : "Timeout",
    }));
    // ...and 10 checks in hour H+1, all ok
    rows.push(
      ...Array.from({ length: 10 }, (_, i) => ({
        monitorId: monitor.id,
        checkedAt: new Date(hour + HOUR + i * 60_000),
        ok: true,
        statusCode: 200,
        responseTimeMs: 50,
        error: null,
      })),
    );
    await prisma.checkResult.createMany({ data: rows });

    await rollupHours(prisma, new Date(hour), new Date(hour + 2 * HOUR));
    await rollupHours(prisma, new Date(hour), new Date(hour + 2 * HOUR)); // again: same result

    const stats = await prisma.hourlyStat.findMany({ where: { monitorId: monitor.id }, orderBy: { hour: "asc" } });
    expect(stats).toHaveLength(2);
    const [h1, h2] = stats;
    expect(h1).toMatchObject({ totalChecks: 20, upChecks: 18, minResponseMs: 100, maxResponseMs: 270 });
    expect(h1!.avgResponseMs).toBeCloseTo(185); // mean of 100..270, timeouts excluded
    expect(h1!.p95ResponseMs).toBeGreaterThan(250);
    expect(h1!.p95ResponseMs).toBeLessThanOrEqual(270);
    expect(h2).toMatchObject({ totalChecks: 10, upChecks: 10, avgResponseMs: 50 });
  });

  it("picks up late-arriving results when the hour is recomputed", async () => {
    const { monitor } = await createUserWithMonitor();
    const hour = Math.floor(Date.now() / HOUR) * HOUR - HOUR;
    await prisma.checkResult.create({ data: { monitorId: monitor.id, checkedAt: new Date(hour + 1000), ok: true, responseTimeMs: 100 } });
    await rollupHours(prisma, new Date(hour), new Date(hour + HOUR));
    await prisma.checkResult.create({ data: { monitorId: monitor.id, checkedAt: new Date(hour + 2000), ok: false, error: "x" } });
    await rollupHours(prisma, new Date(hour), new Date(hour + HOUR));
    const s = await prisma.hourlyStat.findFirstOrThrow({ where: { monitorId: monitor.id } });
    expect(s).toMatchObject({ totalChecks: 2, upChecks: 1 });
  });

  it("prunes raw checks older than the cutoff in batches, keeping rollups", async () => {
    const { monitor } = await createUserWithMonitor();
    const old = Date.now() - 8 * 24 * HOUR;
    await prisma.checkResult.createMany({
      data: Array.from({ length: 25 }, (_, i) => ({ monitorId: monitor.id, checkedAt: new Date(old + i * 1000), ok: true, responseTimeMs: 10 })),
    });
    await prisma.checkResult.create({ data: { monitorId: monitor.id, checkedAt: new Date(), ok: true, responseTimeMs: 10 } });
    await rollupHours(prisma, new Date(old), new Date(old + HOUR));
    const deleted = await pruneCheckResults(prisma, new Date(Date.now() - 7 * 24 * HOUR), 10);
    expect(deleted).toBe(25);
    expect(await prisma.checkResult.count()).toBe(1);
    expect(await prisma.hourlyStat.count()).toBe(1);
  });
});
