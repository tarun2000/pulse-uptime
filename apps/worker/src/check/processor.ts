import type { Job, Queue } from "bullmq";
import type { Redis } from "ioredis";
import type { PrismaClient } from "@pulse/db";
import { SSL_WARNING_DAYS, type AlertPayload } from "@pulse/shared";
import { createDeliveries, enqueueDeliveries } from "../alerts/outbox";
import type { Env } from "../env";
import type { Logger } from "../logger";
import { publishEvents } from "../realtime";
import type { CheckJobData } from "../scheduler";
import { performCheck } from "./http-check";
import { processCheckResult } from "./process-result";
import { fetchCertificate } from "./ssl";

const SSL_RECHECK_MS = 12 * 3_600_000;

export interface CheckDeps {
  env: Env;
  prisma: PrismaClient;
  redis: Redis;
  alertQueue: Queue;
  log: Logger;
}

export function createCheckProcessor(deps: CheckDeps) {
  const { env, prisma, redis, alertQueue, log } = deps;

  return async function processCheck(job: Job<CheckJobData>) {
    const monitor = await prisma.monitor.findUnique({ where: { id: job.data.monitorId } });
    if (!monitor || monitor.isPaused) return { skipped: true };

    const outcome = await performCheck(
      {
        url: monitor.url,
        method: monitor.method,
        timeoutMs: monitor.timeoutMs,
        expectedStatus: monitor.expectedStatus,
        keyword: monitor.keyword,
      },
      { allowedHosts: env.SSRF_ALLOWED_HOSTS },
    );

    const result = await processCheckResult(prisma, {
      monitorId: monitor.id,
      checkedAt: new Date(),
      outcome,
      appUrl: env.APP_URL,
    });
    // After commit: side effects that can't be rolled back.
    await enqueueDeliveries(alertQueue, result.deliveryIds);
    await publishEvents(redis, result.events);

    if (result.events.some((e) => e.type !== "check.completed")) {
      log.info({ monitor: monitor.name, events: result.events.map((e) => e.type), error: outcome.error }, "monitor state changed");
    }

    if (monitor.url.startsWith("https:") && (!monitor.sslCheckedAt || Date.now() - monitor.sslCheckedAt.getTime() > SSL_RECHECK_MS)) {
      await checkSsl(deps, monitor).catch((err) => log.warn({ err: (err as Error).message, monitor: monitor.name }, "ssl check failed"));
    }
    return { ok: outcome.ok, ms: outcome.responseTimeMs };
  };
}

async function checkSsl(deps: CheckDeps, monitor: { id: string; userId: string; name: string; url: string; timeoutMs: number }) {
  const { prisma, alertQueue, env } = deps;
  const u = new URL(monitor.url);
  const cert = await fetchCertificate(u.hostname, Number(u.port || 443), monitor.timeoutMs, env.SSRF_ALLOWED_HOSTS);
  const daysLeft = Math.floor((cert.validTo.getTime() - Date.now()) / 86_400_000);

  const ids = await prisma.$transaction(async (tx) => {
    await tx.monitor.update({
      where: { id: monitor.id },
      data: { sslExpiresAt: cert.validTo, sslIssuer: cert.issuer, sslCheckedAt: new Date() },
    });
    if (daysLeft > SSL_WARNING_DAYS) return [];
    const payload: AlertPayload = {
      event: "SSL_EXPIRING",
      monitor: { id: monitor.id, name: monitor.name, url: monitor.url },
      ssl: { expiresAt: cert.validTo.toISOString(), daysLeft, issuer: cert.issuer },
      appUrl: env.APP_URL,
      occurredAt: new Date().toISOString(),
    };
    // One warning per certificate: the key includes the expiry date, so a renewed cert
    // (new expiry) can warn again in the future, but the same cert never warns twice.
    return createDeliveries(tx, {
      userId: monitor.userId,
      eventType: "SSL_EXPIRING",
      dedupeBase: `ssl:${monitor.id}:${cert.validTo.toISOString().slice(0, 10)}`,
      payload,
    });
  });
  await enqueueDeliveries(alertQueue, ids);
}
