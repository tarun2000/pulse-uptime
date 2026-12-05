import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { processCheckResult } from "../src/check/process-result";
import type { CheckOutcome } from "../src/check/http-check";
import { createUserWithMonitor, prisma, resetDb } from "./db";

const ok: CheckOutcome = { ok: true, statusCode: 200, responseTimeMs: 120, error: null };
const fail: CheckOutcome = { ok: false, statusCode: 503, responseTimeMs: 80, error: "HTTP 503 Service Unavailable" };

let clock = Date.now() - 3_600_000;
const tick = () => new Date((clock += 30_000));
const apply = (monitorId: string, outcome: CheckOutcome, checkedAt = tick()) =>
  processCheckResult(prisma, { monitorId, checkedAt, outcome, appUrl: "http://localhost:3000" });

beforeEach(resetDb);
afterAll(() => prisma.$disconnect());

describe("processCheckResult (state machine + incidents + outbox)", () => {
  it("one failure does not open an incident; two do, with one delivery per channel", async () => {
    const { monitor } = await createUserWithMonitor();
    const first = await apply(monitor.id, fail);
    expect(first.deliveryIds).toEqual([]);
    expect(await prisma.incident.count()).toBe(0);
    expect((await prisma.monitor.findUniqueOrThrow({ where: { id: monitor.id } })).status).toBe("UP");

    const second = await apply(monitor.id, fail);
    expect(second.deliveryIds).toHaveLength(2); // email + webhook
    expect(second.events.map((e) => e.type)).toEqual(["check.completed", "incident.opened"]);
    const incident = await prisma.incident.findFirstOrThrow();
    expect(incident).toMatchObject({ cause: "HTTP 503 Service Unavailable", resolvedAt: null });

    // Further failures don't open more incidents or send more alerts.
    const third = await apply(monitor.id, fail);
    expect(third.deliveryIds).toEqual([]);
    expect(await prisma.incident.count()).toBe(1);
    expect(await prisma.alertDelivery.count()).toBe(2);
  });

  it("recovery closes the incident with a duration and creates recovery deliveries", async () => {
    const { monitor } = await createUserWithMonitor();
    await apply(monitor.id, fail);
    const down = await apply(monitor.id, fail);
    const startedAt = new Date((down.events[1] as { startedAt: string }).startedAt);
    const recoveredAt = new Date(startedAt.getTime() + 5 * 60_000);
    const up = await apply(monitor.id, ok, recoveredAt);
    expect(up.events.map((e) => e.type)).toEqual(["check.completed", "incident.resolved"]);
    expect(up.deliveryIds).toHaveLength(2);
    const incident = await prisma.incident.findFirstOrThrow();
    expect(incident.resolvedAt?.toISOString()).toBe(recoveredAt.toISOString());
    expect((up.events[1] as { durationSeconds: number }).durationSeconds).toBe(300);
    const types = (await prisma.alertDelivery.findMany()).map((d) => d.eventType).sort();
    expect(types).toEqual(["MONITOR_DOWN", "MONITOR_DOWN", "MONITOR_UP", "MONITOR_UP"]);
  });

  it("serialises concurrent results for the same monitor (row lock): exactly one incident", async () => {
    const { monitor } = await createUserWithMonitor();
    // Ten failing checks landing at the same moment from ten "workers".
    const base = Date.now() - 1000;
    await Promise.all(Array.from({ length: 10 }, (_, i) => apply(monitor.id, fail, new Date(base + i))));
    expect(await prisma.incident.count()).toBe(1);
    expect(await prisma.alertDelivery.count()).toBe(2);
    expect(await prisma.checkResult.count()).toBe(10);
  });

  it("ignores stale results that arrive after a newer one", async () => {
    const { monitor } = await createUserWithMonitor();
    const now = Date.now();
    await apply(monitor.id, ok, new Date(now));
    const stale = await apply(monitor.id, fail, new Date(now - 60_000));
    expect(stale.applied).toBe(false);
    const m = await prisma.monitor.findUniqueOrThrow({ where: { id: monitor.id } });
    expect(m.consecutiveFailures).toBe(0);
    expect(await prisma.checkResult.count()).toBe(2); // still recorded as data
  });

  it("ignores results for paused or deleted monitors", async () => {
    const { monitor } = await createUserWithMonitor({ isPaused: true });
    expect((await apply(monitor.id, fail)).applied).toBe(false);
    expect((await apply(monitor.id, fail)).applied).toBe(false);
    expect(await prisma.incident.count()).toBe(0);
    expect((await apply("does-not-exist", fail)).applied).toBe(false);
  });

  it("the database refuses a second open incident for a monitor", async () => {
    const { monitor } = await createUserWithMonitor();
    await prisma.incident.create({ data: { monitorId: monitor.id, cause: "a" } });
    await expect(prisma.incident.create({ data: { monitorId: monitor.id, cause: "b" } })).rejects.toThrow(/Unique constraint/);
  });

  it("alert deliveries are deduplicated by key", async () => {
    const { monitor } = await createUserWithMonitor();
    await apply(monitor.id, fail);
    await apply(monitor.id, fail);
    const before = await prisma.alertDelivery.findMany();
    await expect(
      prisma.alertDelivery.create({ data: { dedupeKey: before[0]!.dedupeKey, channelId: before[0]!.channelId, eventType: "MONITOR_DOWN", payload: {} } }),
    ).rejects.toThrow(/Unique constraint/);
  });
});
