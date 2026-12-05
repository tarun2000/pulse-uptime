import type { MonitorStatus } from "./state-machine";

/**
 * Events the worker publishes to Redis (REALTIME_CHANNEL). The API subscribes and forwards
 * each one to the owning user's Socket.IO room, so the dashboard updates without polling.
 */
export type RealtimeEvent =
  | {
      type: "check.completed";
      userId: string;
      monitorId: string;
      status: MonitorStatus;
      ok: boolean;
      statusCode: number | null;
      responseTimeMs: number | null;
      error: string | null;
      checkedAt: string;
      consecutiveFailures: number;
    }
  | {
      type: "incident.opened";
      userId: string;
      monitorId: string;
      incidentId: string;
      monitorName: string;
      cause: string;
      startedAt: string;
    }
  | {
      type: "incident.resolved";
      userId: string;
      monitorId: string;
      incidentId: string;
      monitorName: string;
      resolvedAt: string;
      durationSeconds: number;
    };

export type RealtimeEventType = RealtimeEvent["type"];
