import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { statusPageSchema, type PublicStatusPageDTO } from "@pulse/shared";
import type { AppContext } from "../context";
import { STATUS_PAGE_TTL_SECONDS, cached, statusPageCacheKey } from "../lib/cache";
import { badRequest, conflict, notFound } from "../lib/errors";
import { statusPageDTO } from "../lib/serialize";
import { dailyBars } from "../lib/stats";

const idParams = z.object({ id: z.string().min(1).max(64) });
const RESERVED_SLUGS = new Set(["admin", "api", "app", "login", "signup", "status", "dashboard", "settings", "www"]);

export async function statusPageRoutes(app: FastifyInstance, ctx: AppContext) {
  const { prisma, redis } = ctx;

  async function own(userId: string, id: string) {
    const p = await prisma.statusPage.findFirst({ where: { id, userId }, include: { monitors: true } });
    if (!p) throw notFound("Status page");
    return p;
  }

  async function assertMonitorsOwned(userId: string, ids: string[]) {
    if (!ids.length) return;
    const count = await prisma.monitor.count({ where: { userId, id: { in: ids } } });
    if (count !== new Set(ids).size) throw badRequest("Unknown monitor in selection");
  }

  async function assertSlugFree(slug: string, exceptId?: string) {
    if (RESERVED_SLUGS.has(slug)) throw conflict("That slug is reserved", { slug: "Reserved" });
    const taken = await prisma.statusPage.findUnique({ where: { slug } });
    if (taken && taken.id !== exceptId) throw conflict("That slug is already taken", { slug: "Already taken" });
  }

  app.get("/status-pages", async (req) => {
    const rows = await prisma.statusPage.findMany({
      where: { userId: req.userId },
      include: { monitors: { orderBy: { position: "asc" } } },
      orderBy: { createdAt: "asc" },
    });
    return { items: rows.map(statusPageDTO) };
  });

  app.post("/status-pages", async (req, reply) => {
    const input = statusPageSchema.parse(req.body);
    await assertSlugFree(input.slug);
    await assertMonitorsOwned(req.userId, input.monitorIds);
    const page = await prisma.statusPage.create({
      data: {
        userId: req.userId,
        slug: input.slug,
        title: input.title,
        description: input.description,
        monitors: { create: [...new Set(input.monitorIds)].map((monitorId, position) => ({ monitorId, position })) },
      },
      include: { monitors: true },
    });
    await redis.del(statusPageCacheKey(page.slug)); // drop a cached "not found"
    return reply.code(201).send({ statusPage: statusPageDTO(page) });
  });

  app.put("/status-pages/:id", async (req) => {
    const { id } = idParams.parse(req.params);
    const existing = await own(req.userId, id);
    const input = statusPageSchema.parse(req.body);
    await assertSlugFree(input.slug, id);
    await assertMonitorsOwned(req.userId, input.monitorIds);
    const page = await prisma.$transaction(async (tx) => {
      await tx.statusPageMonitor.deleteMany({ where: { statusPageId: id } });
      return tx.statusPage.update({
        where: { id },
        data: {
          slug: input.slug,
          title: input.title,
          description: input.description,
          monitors: { create: [...new Set(input.monitorIds)].map((monitorId, position) => ({ monitorId, position })) },
        },
        include: { monitors: { orderBy: { position: "asc" } } },
      });
    });
    await redis.del(statusPageCacheKey(existing.slug), statusPageCacheKey(page.slug));
    return { statusPage: statusPageDTO(page) };
  });

  app.delete("/status-pages/:id", async (req, reply) => {
    const { id } = idParams.parse(req.params);
    const page = await own(req.userId, id);
    await prisma.statusPage.delete({ where: { id } });
    await redis.del(statusPageCacheKey(page.slug));
    return reply.code(204).send();
  });
}

/** Unauthenticated: GET /public/status/:slug. Cached in Redis because it can be hit by anyone. */
export async function publicRoutes(app: FastifyInstance, ctx: AppContext) {
  const { prisma, redis } = ctx;

  app.get("/public/status/:slug", { config: { rateLimit: { max: 120, timeWindow: "1 minute" } } }, async (req, reply) => {
    const { slug } = z.object({ slug: z.string().min(1).max(64) }).parse(req.params);
    const { value, hit } = await cached(redis, statusPageCacheKey(slug.toLowerCase()), STATUS_PAGE_TTL_SECONDS, () =>
      buildPublicPage(slug.toLowerCase()),
    );
    if (!value) throw notFound("Status page");
    reply.header("x-cache", hit ? "HIT" : "MISS");
    reply.header("cache-control", "public, max-age=15, stale-while-revalidate=30");
    return value;
  });

  async function buildPublicPage(slug: string): Promise<PublicStatusPageDTO | null> {
    const page = await prisma.statusPage.findUnique({
      where: { slug },
      include: { monitors: { orderBy: { position: "asc" }, include: { monitor: true } } },
    });
    if (!page) return null;
    const monitors = page.monitors.map((pm) => pm.monitor);
    const ids = monitors.map((m) => m.id);
    const bars = await dailyBars(prisma, ids, 90);
    const incidents = await prisma.incident.findMany({
      where: { monitorId: { in: ids }, startedAt: { gte: new Date(Date.now() - 14 * 86_400_000) } },
      include: { monitor: { select: { name: true } } },
      orderBy: { startedAt: "desc" },
      take: 20,
    });

    const active = monitors.filter((m) => !m.isPaused);
    const down = active.filter((m) => m.status === "DOWN").length;
    const overall: PublicStatusPageDTO["overall"] =
      active.length === 0 ? "unknown" : down === 0 ? "operational" : down === active.length ? "major_outage" : "partial_outage";

    return {
      title: page.title,
      description: page.description,
      overall,
      updatedAt: new Date().toISOString(),
      monitors: monitors.map((m) => {
        const b = bars.get(m.id) ?? [];
        const total = b.reduce((n, d) => n + d.totalChecks, 0);
        const weighted = b.reduce((n, d) => n + (d.uptime ?? 0) * d.totalChecks, 0);
        return {
          id: m.id,
          name: m.name,
          status: m.status,
          uptime90d: total > 0 ? weighted / total : null,
          bars: b,
        };
      }),
      incidents: incidents.map((i) => ({
        id: i.id,
        monitorName: i.monitor.name,
        cause: i.cause,
        startedAt: i.startedAt.toISOString(),
        resolvedAt: i.resolvedAt?.toISOString() ?? null,
        durationSeconds: i.resolvedAt ? Math.round((i.resolvedAt.getTime() - i.startedAt.getTime()) / 1000) : null,
      })),
    };
  }
}
