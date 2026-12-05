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

  if (env.FLAKY_PROXY_TARGET) registerDemoTargetProxy(app, env.FLAKY_PROXY_TARGET);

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

/**
 * All-in-one deployments (one container, one public port) run the flaky demo server on a
 * private port. This exposes it at /demo-target/* so the demo monitor can check it over the
 * public internet like any other site, and the landing page can reach its /_control endpoints.
 *
 * It passes failures through faithfully: a hang stays a hang (until the caller gives up) and a
 * dropped connection is dropped, so the checker sees exactly what a broken real server produces.
 */
function registerDemoTargetProxy(app: FastifyInstance, target: string) {
  const base = target.replace(/\/$/, "");
  const HOP_BY_HOP = new Set(["connection", "keep-alive", "transfer-encoding", "content-length", "content-encoding"]);

  app.route({
    method: ["GET", "HEAD", "POST"],
    url: "/demo-target/*",
    config: { rateLimit: { max: 120, timeWindow: "1 minute" } },
    handler: async (req, reply) => {
      const path = (req.params as { "*": string })["*"] ?? "";
      const controller = new AbortController();
      const onClose = () => controller.abort();
      req.raw.on("close", onClose);
      const timer = setTimeout(() => controller.abort(), 30_000);
      try {
        const upstream = await fetch(`${base}/${path}`, { method: req.method, signal: controller.signal });
        reply.code(upstream.status);
        upstream.headers.forEach((value, key) => {
          // CORS is decided by this API's own policy, not the demo server's wildcard.
          if (!HOP_BY_HOP.has(key) && !key.startsWith("access-control-")) reply.header(key, value);
        });
        return reply.send(Buffer.from(await upstream.arrayBuffer()));
      } catch {
        // Upstream reset the connection or hung past our cap: mirror it by dropping ours.
        reply.raw.destroy();
        return reply;
      } finally {
        clearTimeout(timer);
        req.raw.off("close", onClose);
      }
    },
  });
}
