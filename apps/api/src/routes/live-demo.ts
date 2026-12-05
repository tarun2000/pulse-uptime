import type { FastifyInstance } from "fastify";
import type { LiveDemoDTO } from "@pulse/shared";
import type { AppContext } from "../context";
import { notFound } from "../lib/errors";

/**
 * GET /public/live-demo: live state of ONE monitor, the demo account's flaky server.
 * The landing page polls it so visitors can break the demo server and watch Pulse react.
 * It exposes nothing else: no other monitors, no user data, and no URL beyond the flaky server's.
 */
export async function liveDemoRoutes(app: FastifyInstance, ctx: AppContext) {
  const { env, prisma } = ctx;

  app.get("/public/live-demo", { config: { rateLimit: { max: 60, timeWindow: "1 minute" } } }, async (_req, reply) => {
    if (!env.FLAKY_URL) throw notFound("Live demo");
    const monitor = await prisma.monitor.findFirst({
      where: { url: env.FLAKY_URL, user: { email: env.DEMO_EMAIL } },
      select: { id: true, name: true, status: true, isPaused: true, consecutiveFailures: true, intervalSeconds: true, lastCheckedAt: true },
    });
    if (!monitor) throw notFound("Live demo");

    const [checks, open, lastResolved] = await Promise.all([
      prisma.checkResult.findMany({
        where: { monitorId: monitor.id },
        orderBy: { checkedAt: "desc" },
        take: 12,
        select: { checkedAt: true, ok: true, responseTimeMs: true, statusCode: true, error: true },
      }),
      prisma.incident.findFirst({ where: { monitorId: monitor.id, resolvedAt: null }, select: { startedAt: true, cause: true } }),
      prisma.incident.findFirst({
        where: { monitorId: monitor.id, resolvedAt: { not: null } },
        orderBy: { resolvedAt: "desc" },
        select: { startedAt: true, resolvedAt: true, cause: true },
      }),
    ]);

    const controlUrl = env.FLAKY_PUBLIC_URL ? `${env.FLAKY_PUBLIC_URL.replace(/\/$/, "")}/_control` : null;
    const body: LiveDemoDTO = {
      monitor: {
        name: monitor.name,
        status: monitor.isPaused ? "PAUSED" : monitor.status,
        consecutiveFailures: monitor.consecutiveFailures,
        intervalSeconds: monitor.intervalSeconds,
        lastCheckedAt: monitor.lastCheckedAt?.toISOString() ?? null,
      },
      checks: checks.map((c) => ({ ...c, checkedAt: c.checkedAt.toISOString() })),
      openIncident: open ? { startedAt: open.startedAt.toISOString(), cause: open.cause } : null,
      lastResolved: lastResolved?.resolvedAt
        ? { startedAt: lastResolved.startedAt.toISOString(), resolvedAt: lastResolved.resolvedAt.toISOString(), cause: lastResolved.cause }
        : null,
      controlUrl,
    };
    reply.header("cache-control", "no-store");
    return body;
  });
}
