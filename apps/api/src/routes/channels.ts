import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { alertChannelSchema, validateMonitorUrl, type AlertDeliveryDTO, type AlertPayload } from "@pulse/shared";
import type { AppContext } from "../context";
import { badRequest, notFound } from "../lib/errors";
import { channelDTO } from "../lib/serialize";

const idParams = z.object({ id: z.string().min(1).max(64) });

export async function channelRoutes(app: FastifyInstance, ctx: AppContext) {
  const { prisma, env, alertQueue } = ctx;

  function validate(input: z.infer<typeof alertChannelSchema>) {
    if (input.type === "TELEGRAM" && !env.TELEGRAM_BOT_TOKEN) {
      throw badRequest("Telegram is not configured on this server (TELEGRAM_BOT_TOKEN is empty)");
    }
    if (input.type === "WEBHOOK") {
      const problem = validateMonitorUrl(input.config.url, env.SSRF_ALLOWED_HOSTS);
      if (problem) throw badRequest(problem, { "config.url": problem });
    }
  }

  async function own(userId: string, id: string) {
    const c = await prisma.alertChannel.findFirst({ where: { id, userId } });
    if (!c) throw notFound("Alert channel");
    return c;
  }

  app.get("/config", async () => ({ telegramEnabled: Boolean(env.TELEGRAM_BOT_TOKEN) }));

  app.get("/alert-channels", async (req) => {
    const rows = await prisma.alertChannel.findMany({ where: { userId: req.userId }, orderBy: { createdAt: "asc" } });
    return { items: rows.map(channelDTO) };
  });

  app.post("/alert-channels", async (req, reply) => {
    const input = alertChannelSchema.parse(req.body);
    validate(input);
    const count = await prisma.alertChannel.count({ where: { userId: req.userId } });
    if (count >= 20) throw badRequest("You can have at most 20 alert channels");
    const row = await prisma.alertChannel.create({
      data: { userId: req.userId, type: input.type, name: input.name, config: input.config },
    });
    return reply.code(201).send({ channel: channelDTO(row) });
  });

  app.patch("/alert-channels/:id", async (req) => {
    const { id } = idParams.parse(req.params);
    const existing = await own(req.userId, id);
    const body = z
      .object({ enabled: z.boolean().optional(), name: z.string().trim().min(1).max(80).optional(), config: z.record(z.string(), z.string()).optional() })
      .parse(req.body);
    let config = existing.config as Record<string, string>;
    if (body.config) {
      const parsed = alertChannelSchema.parse({ type: existing.type, name: body.name ?? existing.name, config: body.config });
      validate(parsed);
      config = parsed.config;
    }
    const row = await prisma.alertChannel.update({
      where: { id },
      data: { enabled: body.enabled, name: body.name, config },
    });
    return { channel: channelDTO(row) };
  });

  app.delete("/alert-channels/:id", async (req, reply) => {
    const { id } = idParams.parse(req.params);
    await own(req.userId, id);
    await prisma.alertChannel.delete({ where: { id } });
    return reply.code(204).send();
  });

  /** Sends a test notification through the real alert pipeline (queue -> worker -> provider). */
  app.post("/alert-channels/:id/test", { config: { rateLimit: { max: 5, timeWindow: "1 minute" } } }, async (req) => {
    const { id } = idParams.parse(req.params);
    const channel = await own(req.userId, id);
    const payload: AlertPayload = {
      event: "TEST",
      monitor: { id: "test", name: "Test monitor", url: "https://example.com" },
      appUrl: env.APP_URL,
      occurredAt: new Date().toISOString(),
    };
    const dedupeKey = `test:${channel.id}:${randomUUID()}`;
    const delivery = await prisma.alertDelivery.create({
      data: { dedupeKey, channelId: channel.id, eventType: "TEST", payload: payload as object },
    });
    await alertQueue.add("deliver", { deliveryId: delivery.id }, { jobId: `delivery_${delivery.id}`, attempts: 5, backoff: { type: "exponential", delay: 5_000 } });
    return { ok: true, deliveryId: delivery.id };
  });

  app.get("/alert-deliveries", async (req) => {
    const { limit } = z.object({ limit: z.coerce.number().int().min(1).max(100).default(20) }).parse(req.query);
    const rows = await prisma.alertDelivery.findMany({
      where: { channel: { userId: req.userId } },
      include: { channel: { select: { name: true, type: true } } },
      orderBy: { createdAt: "desc" },
      take: limit,
    });
    const items: AlertDeliveryDTO[] = rows.map((r) => ({
      id: r.id,
      channelId: r.channelId,
      channelName: r.channel.name,
      channelType: r.channel.type,
      eventType: r.eventType,
      status: r.status,
      attempts: r.attempts,
      lastError: r.lastError,
      sentAt: r.sentAt?.toISOString() ?? null,
      createdAt: r.createdAt.toISOString(),
      monitorName: (r.payload as unknown as AlertPayload | null)?.monitor?.name ?? null,
    }));
    return { items };
  });
}
