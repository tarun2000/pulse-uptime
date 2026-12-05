import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  createMonitorSchema,
  paginationSchema,
  rangeSchema,
  updateMonitorSchema,
  validateMonitorUrl,
  type CheckResultDTO,
  type Paginated,
} from "@pulse/shared";
import type { AppContext } from "../context";
import { invalidateStatusPagesFor } from "../lib/cache";
import { badRequest, notFound } from "../lib/errors";
import { incidentDTO, monitorDTO } from "../lib/serialize";
import { dailyBars, listExtras, monitorStats } from "../lib/stats";

const MAX_MONITORS_PER_USER = 50;
const idParams = z.object({ id: z.string().min(1).max(64) });

/** Keyset cursor for check results: "<checkedAt ISO>_<id>". Stable under inserts, unlike OFFSET. */
const encodeCursor = (checkedAt: Date, id: bigint) => `${checkedAt.toISOString()}_${id}`;
function decodeCursor(cursor: string): { checkedAt: Date; id: bigint } {
  const [ts, id] = cursor.split("_");
  const checkedAt = new Date(ts ?? "");
  if (!id || Number.isNaN(checkedAt.getTime()) || !/^\d+$/.test(id)) throw badRequest("Invalid cursor");
  return { checkedAt, id: BigInt(id) };
}

export async function monitorRoutes(app: FastifyInstance, ctx: AppContext) {
  const { prisma, env, redis } = ctx;

  /** Every lookup is scoped by userId: a monitor that isn't yours is indistinguishable from one that doesn't exist. */
  async function ownMonitor(userId: string, id: string) {
    const m = await prisma.monitor.findFirst({ where: { id, userId } });
    if (!m) throw notFound("Monitor");
    return m;
  }

  function checkUrl(url: string) {
    const problem = validateMonitorUrl(url, env.SSRF_ALLOWED_HOSTS);
    if (problem) throw badRequest(problem, { url: problem });
  }

  app.get("/monitors", async (req) => {
    const monitors = await prisma.monitor.findMany({
      where: { userId: req.userId },
      orderBy: [{ createdAt: "asc" }],
    });
    const extras = await listExtras(prisma, monitors.map((m) => m.id));
    return { items: monitors.map((m) => monitorDTO(m, extras.get(m.id))) };
  });

  app.post("/monitors", async (req, reply) => {
    const input = createMonitorSchema.parse(req.body);
    checkUrl(input.url);
    const count = await prisma.monitor.count({ where: { userId: req.userId } });
    if (count >= MAX_MONITORS_PER_USER) throw badRequest(`You can have at most ${MAX_MONITORS_PER_USER} monitors`);
    const monitor = await prisma.monitor.create({
      data: { ...input, userId: req.userId, nextCheckAt: new Date() }, // checked on the next scheduler tick
    });
    return reply.code(201).send({ monitor: monitorDTO(monitor) });
  });

  app.get("/monitors/:id", async (req) => {
    const { id } = idParams.parse(req.params);
    const m = await ownMonitor(req.userId, id);
    const extras = await listExtras(prisma, [m.id]);
    return { monitor: monitorDTO(m, extras.get(m.id)) };
  });

  app.patch("/monitors/:id", async (req) => {
    const { id } = idParams.parse(req.params);
    const existing = await ownMonitor(req.userId, id);
    const input = updateMonitorSchema.parse(req.body);
    // Cross-field rules must hold against the merged result, not just the patch.
    const merged = createMonitorSchema.parse({ ...existing, keyword: existing.keyword, ...input });
    if (input.url) checkUrl(input.url);
    const scheduleChanged =
      merged.url !== existing.url || merged.intervalSeconds !== existing.intervalSeconds || merged.method !== existing.method;
    const monitor = await prisma.monitor.update({
      where: { id },
      data: {
        name: merged.name,
        url: merged.url,
        method: merged.method,
        intervalSeconds: merged.intervalSeconds,
        timeoutMs: merged.timeoutMs,
        expectedStatus: merged.expectedStatus,
        keyword: merged.keyword,
        ...(scheduleChanged && !existing.isPaused ? { nextCheckAt: new Date() } : {}),
        ...(merged.url !== existing.url ? { sslCheckedAt: null, sslExpiresAt: null, sslIssuer: null } : {}),
      },
    });
    await invalidateStatusPagesFor(prisma, redis, [id]);
    return { monitor: monitorDTO(monitor) };
  });

  app.post("/monitors/:id/pause", async (req) => {
    const { id } = idParams.parse(req.params);
    await ownMonitor(req.userId, id);
    const monitor = await prisma.$transaction(async (tx) => {
      // A paused monitor gets no more checks, so an open incident would never close on its own.
      await tx.incident.updateMany({ where: { monitorId: id, resolvedAt: null }, data: { resolvedAt: new Date() } });
      return tx.monitor.update({ where: { id }, data: { isPaused: true, status: "PAUSED", consecutiveFailures: 0 } });
    });
    await invalidateStatusPagesFor(prisma, redis, [id]);
    return { monitor: monitorDTO(monitor) };
  });

  app.post("/monitors/:id/resume", async (req) => {
    const { id } = idParams.parse(req.params);
    await ownMonitor(req.userId, id);
    const monitor = await prisma.monitor.update({
      where: { id },
      data: { isPaused: false, status: "PENDING", consecutiveFailures: 0, nextCheckAt: new Date() },
    });
    await invalidateStatusPagesFor(prisma, redis, [id]);
    return { monitor: monitorDTO(monitor) };
  });

  /** Ask the scheduler to check this monitor on its next tick. */
  app.post("/monitors/:id/check-now", async (req) => {
    const { id } = idParams.parse(req.params);
    const m = await ownMonitor(req.userId, id);
    if (m.isPaused) throw badRequest("Resume the monitor first");
    await prisma.monitor.update({ where: { id }, data: { nextCheckAt: new Date() } });
    return { ok: true };
  });

  app.delete("/monitors/:id", async (req, reply) => {
    const { id } = idParams.parse(req.params);
    await ownMonitor(req.userId, id);
    await invalidateStatusPagesFor(prisma, redis, [id]);
    await prisma.monitor.delete({ where: { id } }); // cascades to checks, stats, incidents
    return reply.code(204).send();
  });

  app.get("/monitors/:id/stats", async (req) => {
    const { id } = idParams.parse(req.params);
    const { range } = z.object({ range: rangeSchema.default("24h") }).parse(req.query);
    await ownMonitor(req.userId, id);
    return monitorStats(prisma, id, range);
  });

  app.get("/monitors/:id/daily", async (req) => {
    const { id } = idParams.parse(req.params);
    const { days } = z.object({ days: z.coerce.number().int().min(1).max(90).default(90) }).parse(req.query);
    await ownMonitor(req.userId, id);
    const bars = await dailyBars(prisma, [id], days);
    return { bars: bars.get(id) ?? [] };
  });

  app.get("/monitors/:id/checks", async (req): Promise<Paginated<CheckResultDTO>> => {
    const { id } = idParams.parse(req.params);
    const { cursor, limit } = paginationSchema.parse(req.query);
    const { status } = z.object({ status: z.enum(["all", "failed"]).default("all") }).parse(req.query);
    await ownMonitor(req.userId, id);
    const after = cursor ? decodeCursor(cursor) : null;
    const rows = await prisma.checkResult.findMany({
      where: {
        monitorId: id,
        ...(status === "failed" ? { ok: false } : {}),
        ...(after
          ? {
              OR: [
                { checkedAt: { lt: after.checkedAt } },
                { checkedAt: after.checkedAt, id: { lt: after.id } },
              ],
            }
          : {}),
      },
      orderBy: [{ checkedAt: "desc" }, { id: "desc" }],
      take: limit + 1,
    });
    const page = rows.slice(0, limit);
    const last = page[page.length - 1];
    return {
      items: page.map((r) => ({
        id: r.id.toString(),
        checkedAt: r.checkedAt.toISOString(),
        ok: r.ok,
        statusCode: r.statusCode,
        responseTimeMs: r.responseTimeMs,
        error: r.error,
      })),
      nextCursor: rows.length > limit && last ? encodeCursor(last.checkedAt, last.id) : null,
    };
  });

  app.get("/monitors/:id/incidents", async (req) => {
    const { id } = idParams.parse(req.params);
    const { cursor, limit } = paginationSchema.parse(req.query);
    await ownMonitor(req.userId, id);
    const rows = await prisma.incident.findMany({
      where: { monitorId: id },
      include: { monitor: { select: { name: true } } },
      orderBy: [{ startedAt: "desc" }, { id: "desc" }],
      take: limit + 1,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    });
    const page = rows.slice(0, limit);
    return { items: page.map(incidentDTO), nextCursor: rows.length > limit ? (page[page.length - 1]?.id ?? null) : null };
  });
}
