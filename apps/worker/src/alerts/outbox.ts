import type { Queue } from "bullmq";
import type { Prisma, PrismaClient } from "@pulse/db";
import type { AlertEventType, AlertPayload } from "@pulse/shared";
import { MAX_ALERT_ATTEMPTS } from "./dispatcher";

type Tx = Prisma.TransactionClient;

/**
 * Transactional outbox: alert deliveries are INSERTed in the same DB transaction that
 * opens/closes the incident. Either both happen or neither does, so a crash can never
 * leave an incident without its alert (or an alert without its incident).
 * Enqueuing to BullMQ happens after commit; if that step is lost, the outbox sweeper
 * (maintenance job) re-enqueues anything still PENDING.
 */
export async function createDeliveries(
  tx: Tx,
  args: { userId: string; eventType: AlertEventType; dedupeBase: string; incidentId?: string; payload: AlertPayload },
): Promise<string[]> {
  const channels = await tx.alertChannel.findMany({ where: { userId: args.userId, enabled: true }, select: { id: true } });
  if (channels.length === 0) return [];
  const keys = channels.map((c) => `${args.dedupeBase}:${c.id}`);
  await tx.alertDelivery.createMany({
    data: channels.map((c, i) => ({
      dedupeKey: keys[i]!,
      channelId: c.id,
      incidentId: args.incidentId ?? null,
      eventType: args.eventType,
      payload: args.payload as unknown as Prisma.InputJsonValue,
    })),
    skipDuplicates: true, // ON CONFLICT (dedupe_key) DO NOTHING: replays are no-ops
  });
  const rows = await tx.alertDelivery.findMany({ where: { dedupeKey: { in: keys }, status: "PENDING" }, select: { id: true } });
  return rows.map((r) => r.id);
}

export const alertJobOptions = {
  attempts: MAX_ALERT_ATTEMPTS,
  backoff: { type: "exponential" as const, delay: 5_000 },
  removeOnComplete: { age: 86_400, count: 10_000 },
  removeOnFail: { age: 7 * 86_400 },
};

export async function enqueueDeliveries(queue: Queue, ids: string[]) {
  if (ids.length === 0) return;
  // jobId = delivery id: adding the same delivery twice while its job exists is a no-op.
  await queue.addBulk(ids.map((id) => ({ name: "deliver", data: { deliveryId: id }, opts: { ...alertJobOptions, jobId: `delivery_${id}` } })));
}

/** Outbox relay: re-enqueue deliveries that were committed but never (or no longer) queued. */
export async function sweepOutbox(prisma: PrismaClient, queue: Queue): Promise<number> {
  const cutoff = new Date(Date.now() - 60_000);
  const stuck = await prisma.alertDelivery.findMany({
    where: {
      attempts: { lt: MAX_ALERT_ATTEMPTS },
      OR: [
        { status: "PENDING", createdAt: { lt: cutoff } },
        { status: "SENDING", lockedUntil: { lt: new Date() } },
      ],
    },
    select: { id: true },
    take: 500,
  });
  await enqueueDeliveries(queue, stuck.map((s) => s.id));
  return stuck.length;
}
