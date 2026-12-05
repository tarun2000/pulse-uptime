import type { Monitor, PrismaClient } from "@pulse/db";
import { transition, type AlertPayload, type RealtimeEvent } from "@pulse/shared";
import { createDeliveries } from "../alerts/outbox";
import type { CheckOutcome } from "./http-check";

export interface ProcessResult {
  /** Realtime events to publish after commit. */
  events: RealtimeEvent[];
  /** AlertDelivery ids created by this result, to enqueue after commit. */
  deliveryIds: string[];
  /** Whether the result changed monitor state (false for paused/deleted/stale results). */
  applied: boolean;
}

/**
 * Apply one check outcome to a monitor, atomically:
 *
 *   BEGIN
 *     SELECT ... FROM monitors WHERE id = $1 FOR UPDATE   -- serialise results per monitor
 *     INSERT check_results
 *     state machine (UP/DOWN, consecutive failures)
 *     open or close incident (+ outbox rows for alerts)
 *     UPDATE monitors
 *   COMMIT
 *
 * The row lock means two workers finishing checks for the same monitor at the same moment
 * can't both read "1 failure so far" and both decide "that's 2, open an incident".
 */
export async function processCheckResult(
  prisma: PrismaClient,
  args: { monitorId: string; checkedAt: Date; outcome: CheckOutcome; appUrl: string },
): Promise<ProcessResult> {
  const { monitorId, checkedAt, outcome, appUrl } = args;

  return prisma.$transaction(async (tx) => {
    const locked = await tx.$queryRaw<Monitor[]>`
      SELECT id, user_id AS "userId", name, url, status, is_paused AS "isPaused",
             consecutive_failures AS "consecutiveFailures", last_checked_at AS "lastCheckedAt"
      FROM monitors WHERE id = ${monitorId} FOR UPDATE
    `;
    const m = locked[0];
    if (!m) return { events: [], deliveryIds: [], applied: false }; // deleted mid-check

    await tx.checkResult.create({
      data: {
        monitorId,
        checkedAt,
        ok: outcome.ok,
        statusCode: outcome.statusCode,
        responseTimeMs: outcome.responseTimeMs,
        error: outcome.error,
      },
    });

    // Paused while the check was in flight, or an older check finishing after a newer one:
    // record the data point but don't let it move the state machine backwards.
    if (m.isPaused || (m.lastCheckedAt && m.lastCheckedAt > checkedAt)) {
      return { events: [], deliveryIds: [], applied: false };
    }

    const { next, event } = transition({ status: m.status, consecutiveFailures: m.consecutiveFailures }, outcome.ok);
    const events: RealtimeEvent[] = [];
    let deliveryIds: string[] = [];
    const monitorRef = { id: m.id, name: m.name, url: m.url };

    if (event === "WENT_DOWN") {
      const existing = await tx.incident.findFirst({ where: { monitorId, resolvedAt: null } });
      if (!existing) {
        const cause = outcome.error ?? "Check failed";
        const incident = await tx.incident.create({ data: { monitorId, cause, startedAt: checkedAt } });
        const payload: AlertPayload = {
          event: "MONITOR_DOWN",
          monitor: monitorRef,
          incident: { id: incident.id, cause, startedAt: incident.startedAt.toISOString() },
          appUrl,
          occurredAt: checkedAt.toISOString(),
        };
        deliveryIds = await createDeliveries(tx, {
          userId: m.userId,
          eventType: "MONITOR_DOWN",
          dedupeBase: `incident:${incident.id}:down`,
          incidentId: incident.id,
          payload,
        });
        events.push({
          type: "incident.opened",
          userId: m.userId,
          monitorId,
          incidentId: incident.id,
          monitorName: m.name,
          cause,
          startedAt: incident.startedAt.toISOString(),
        });
      }
    }

    if (event === "RECOVERED") {
      const open = await tx.incident.findFirst({ where: { monitorId, resolvedAt: null } });
      if (open) {
        const resolved = await tx.incident.update({ where: { id: open.id }, data: { resolvedAt: checkedAt } });
        const durationSeconds = Math.max(0, Math.round((checkedAt.getTime() - open.startedAt.getTime()) / 1000));
        const payload: AlertPayload = {
          event: "MONITOR_UP",
          monitor: monitorRef,
          incident: {
            id: open.id,
            cause: open.cause,
            startedAt: open.startedAt.toISOString(),
            resolvedAt: resolved.resolvedAt!.toISOString(),
            durationSeconds,
          },
          appUrl,
          occurredAt: checkedAt.toISOString(),
        };
        deliveryIds = await createDeliveries(tx, {
          userId: m.userId,
          eventType: "MONITOR_UP",
          dedupeBase: `incident:${open.id}:up`,
          incidentId: open.id,
          payload,
        });
        events.push({
          type: "incident.resolved",
          userId: m.userId,
          monitorId,
          incidentId: open.id,
          monitorName: m.name,
          resolvedAt: checkedAt.toISOString(),
          durationSeconds,
        });
      }
    }

    await tx.monitor.update({
      where: { id: monitorId },
      data: {
        status: next.status,
        consecutiveFailures: next.consecutiveFailures,
        lastCheckedAt: checkedAt,
        lastResponseTimeMs: outcome.responseTimeMs,
        lastStatusCode: outcome.statusCode,
        lastError: outcome.error,
      },
    });

    events.unshift({
      type: "check.completed",
      userId: m.userId,
      monitorId,
      status: next.status,
      ok: outcome.ok,
      statusCode: outcome.statusCode,
      responseTimeMs: outcome.responseTimeMs,
      error: outcome.error,
      checkedAt: checkedAt.toISOString(),
      consecutiveFailures: next.consecutiveFailures,
    });
    return { events, deliveryIds, applied: true };
  });
}
