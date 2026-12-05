import type { PrismaClient } from "@pulse/db";
import type { AlertChannelType, AlertPayload } from "@pulse/shared";
import type { Sender } from "./senders/types";

export const MAX_ALERT_ATTEMPTS = 5;
const LEASE_MS = 60_000;

export interface ClaimedDelivery {
  id: string;
  dedupeKey: string;
  payload: AlertPayload;
  channel: { id: string; type: AlertChannelType; config: Record<string, string>; enabled: boolean };
}

/** Persistence operations the dispatcher needs. Abstracted so the idempotency logic is unit-testable. */
export interface DeliveryStore {
  /**
   * Atomically move a delivery into SENDING and return it, or return null if it must not be
   * sent (already SENT, or currently leased by another worker).
   */
  claim(deliveryId: string, leaseMs: number): Promise<ClaimedDelivery | null>;
  markSent(deliveryId: string): Promise<void>;
  markFailed(deliveryId: string, error: string): Promise<void>;
}

export type DeliverResult = "sent" | "skipped" | "disabled";

/**
 * Deliver one alert, at most once per dedupe key (modulo the provider-side window explained in
 * docs/ARCHITECTURE.md). Layers of protection against double-sending:
 *   1. AlertDelivery.dedupe_key is UNIQUE  -> the same event can't create two rows.
 *   2. BullMQ jobId = delivery id           -> the same row can't be queued twice concurrently.
 *   3. claim() is a conditional UPDATE      -> only one worker may hold the send lease.
 *   4. Provider idempotency keys            -> a retry after "sent but crashed before markSent"
 *                                              is de-duplicated by Resend / webhook receivers.
 * Throws on send failure so BullMQ retries with exponential backoff.
 */
export async function deliver(
  store: DeliveryStore,
  senders: Record<AlertChannelType, Sender>,
  deliveryId: string,
): Promise<DeliverResult> {
  const d = await store.claim(deliveryId, LEASE_MS);
  if (!d) return "skipped";
  if (!d.channel.enabled) {
    await store.markSent(deliveryId); // nothing to do; don't retry forever
    return "disabled";
  }
  try {
    await senders[d.channel.type]({ channel: d.channel, payload: d.payload, idempotencyKey: d.dedupeKey });
  } catch (err) {
    await store.markFailed(deliveryId, err instanceof Error ? err.message : String(err));
    throw err;
  }
  await store.markSent(deliveryId);
  return "sent";
}

export function prismaDeliveryStore(prisma: PrismaClient): DeliveryStore {
  return {
    async claim(id, leaseMs) {
      const now = new Date();
      // Conditional update = compare-and-swap. Two workers racing on the same id: one gets count=1.
      const claimed = await prisma.alertDelivery.updateMany({
        where: {
          id,
          attempts: { lt: MAX_ALERT_ATTEMPTS },
          OR: [
            { status: "PENDING" },
            { status: "FAILED" },
            { status: "SENDING", lockedUntil: { lt: now } }, // previous holder crashed
          ],
        },
        data: { status: "SENDING", lockedUntil: new Date(now.getTime() + leaseMs), attempts: { increment: 1 } },
      });
      if (claimed.count === 0) return null;
      const row = await prisma.alertDelivery.findUnique({ where: { id }, include: { channel: true } });
      if (!row) return null;
      return {
        id: row.id,
        dedupeKey: row.dedupeKey,
        payload: row.payload as unknown as AlertPayload,
        channel: {
          id: row.channel.id,
          type: row.channel.type,
          config: row.channel.config as Record<string, string>,
          enabled: row.channel.enabled,
        },
      };
    },
    async markSent(id) {
      await prisma.alertDelivery.update({
        where: { id },
        data: { status: "SENT", sentAt: new Date(), lockedUntil: null, lastError: null },
      });
    },
    async markFailed(id, error) {
      await prisma.alertDelivery.update({
        where: { id },
        data: { status: "FAILED", lockedUntil: null, lastError: error.slice(0, 500) },
      });
    },
  };
}
