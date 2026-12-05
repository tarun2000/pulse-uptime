import type { MonitorStatus } from "./state-machine";

export type { MonitorStatus };
export type HttpMethod = "GET" | "HEAD";
export type AlertChannelType = "EMAIL" | "TELEGRAM" | "WEBHOOK";
export type AlertEventType = "MONITOR_DOWN" | "MONITOR_UP" | "SSL_EXPIRING" | "TEST";

export interface PublicUser {
  id: string;
  email: string;
  name: string;
  createdAt: string;
  /** The shared demo account on a public deployment: it can browse but not change anything. */
  readOnly: boolean;
}

export interface MonitorDTO {
  id: string;
  name: string;
  url: string;
  method: HttpMethod;
  intervalSeconds: number;
  timeoutMs: number;
  expectedStatus: string;
  keyword: string | null;
  status: MonitorStatus;
  isPaused: boolean;
  consecutiveFailures: number;
  lastCheckedAt: string | null;
  lastResponseTimeMs: number | null;
  lastStatusCode: number | null;
  lastError: string | null;
  sslExpiresAt: string | null;
  sslIssuer: string | null;
  createdAt: string;
  /** Uptime over the last 24h, 0-100, null when there is no data yet. */
  uptime24h: number | null;
  /** Last ~30 response times, oldest first, for sparklines. */
  sparkline: Array<number | null>;
}

export interface CheckResultDTO {
  id: string;
  checkedAt: string;
  ok: boolean;
  statusCode: number | null;
  responseTimeMs: number | null;
  error: string | null;
}

export interface IncidentDTO {
  id: string;
  monitorId: string;
  monitorName: string;
  cause: string;
  startedAt: string;
  resolvedAt: string | null;
  durationSeconds: number | null;
}

export interface SeriesPoint {
  t: string;
  avg: number | null;
  p95: number | null;
  uptime: number | null;
}

export interface DailyBar {
  date: string; // YYYY-MM-DD (UTC)
  uptime: number | null; // null = no data
  totalChecks: number;
  incidents: number;
  downtimeSeconds: number;
}

export interface MonitorStatsDTO {
  range: "24h" | "7d" | "30d";
  uptime: number | null;
  avgResponseMs: number | null;
  p95ResponseMs: number | null;
  totalChecks: number;
  series: SeriesPoint[];
}

export interface OverviewDTO {
  total: number;
  up: number;
  down: number;
  paused: number;
  pending: number;
  uptime24h: number | null;
  openIncidents: number;
  avgResponseMs24h: number | null;
}

export interface AlertChannelDTO {
  id: string;
  type: AlertChannelType;
  name: string;
  config: Record<string, string>;
  enabled: boolean;
  createdAt: string;
}

export interface StatusPageDTO {
  id: string;
  slug: string;
  title: string;
  description: string | null;
  monitorIds: string[];
  createdAt: string;
}

export interface PublicStatusPageDTO {
  title: string;
  description: string | null;
  overall: "operational" | "partial_outage" | "major_outage" | "unknown";
  updatedAt: string;
  monitors: Array<{
    id: string;
    name: string;
    status: MonitorStatus;
    uptime90d: number | null;
    bars: DailyBar[];
  }>;
  incidents: Array<{
    id: string;
    monitorName: string;
    cause: string;
    startedAt: string;
    resolvedAt: string | null;
    durationSeconds: number | null;
  }>;
}

export interface Paginated<T> {
  items: T[];
  nextCursor: string | null;
}

/** What the alert worker needs to render a notification. Stored on AlertDelivery.payload. */
export interface AlertPayload {
  event: AlertEventType;
  monitor: { id: string; name: string; url: string };
  incident?: {
    id: string;
    cause: string;
    startedAt: string;
    resolvedAt?: string | null;
    durationSeconds?: number | null;
  };
  ssl?: { expiresAt: string; daysLeft: number; issuer: string | null };
  appUrl: string;
  occurredAt: string;
}

export interface AlertDeliveryDTO {
  id: string;
  channelId: string;
  channelName: string;
  channelType: AlertChannelType;
  eventType: AlertEventType;
  status: "PENDING" | "SENDING" | "SENT" | "FAILED";
  attempts: number;
  lastError: string | null;
  sentAt: string | null;
  createdAt: string;
  monitorName: string | null;
}

/** GET /public/live-demo: the landing page's "break the demo server" panel. */
export interface LiveDemoDTO {
  monitor: {
    name: string;
    status: MonitorStatus;
    consecutiveFailures: number;
    intervalSeconds: number;
    lastCheckedAt: string | null;
  };
  /** Newest first. */
  checks: Array<{ checkedAt: string; ok: boolean; responseTimeMs: number | null; statusCode: number | null; error: string | null }>;
  openIncident: { startedAt: string; cause: string } | null;
  lastResolved: { startedAt: string; resolvedAt: string; cause: string } | null;
  /** Browser-reachable flaky-server control endpoint, or null if not exposed. */
  controlUrl: string | null;
}
