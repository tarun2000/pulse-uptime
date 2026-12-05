import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { paginationSchema } from "@pulse/shared";
import type { AppContext } from "../context";
import { incidentDTO } from "../lib/serialize";
import { overview } from "../lib/stats";

export async function incidentRoutes(app: FastifyInstance, { prisma }: AppContext) {
  app.get("/overview", async (req) => overview(prisma, req.userId));

  app.get("/incidents", async (req) => {
    const { cursor, limit } = paginationSchema.parse(req.query);
    const { status } = z.object({ status: z.enum(["all", "open", "resolved"]).default("all") }).parse(req.query);
    const rows = await prisma.incident.findMany({
      where: {
        monitor: { userId: req.userId },
        ...(status === "open" ? { resolvedAt: null } : status === "resolved" ? { resolvedAt: { not: null } } : {}),
      },
      include: { monitor: { select: { name: true } } },
      orderBy: [{ startedAt: "desc" }, { id: "desc" }],
      take: limit + 1,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    });
    const page = rows.slice(0, limit);
    return { items: page.map(incidentDTO), nextCursor: rows.length > limit ? (page[page.length - 1]?.id ?? null) : null };
  });
}
