import type { AlertChannel, Incident, Monitor, StatusPage } from "@pulse/db";
import type { AlertChannelDTO, IncidentDTO, MonitorDTO, StatusPageDTO } from "@pulse/shared";

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);

export function monitorDTO(
  m: Monitor,
  extras: { uptime24h?: number | null; sparkline?: Array<number | null> } = {},
): MonitorDTO {
  return {
    id: m.id,
    name: m.name,
    url: m.url,
    method: m.method,
    intervalSeconds: m.intervalSeconds,
    timeoutMs: m.timeoutMs,
    expectedStatus: m.expectedStatus,
    keyword: m.keyword,
    status: m.status,
    isPaused: m.isPaused,
    consecutiveFailures: m.consecutiveFailures,
    lastCheckedAt: iso(m.lastCheckedAt),
    lastResponseTimeMs: m.lastResponseTimeMs,
    lastStatusCode: m.lastStatusCode,
    lastError: m.lastError,
    sslExpiresAt: iso(m.sslExpiresAt),
    sslIssuer: m.sslIssuer,
    createdAt: m.createdAt.toISOString(),
    uptime24h: extras.uptime24h ?? null,
    sparkline: extras.sparkline ?? [],
  };
}

export function incidentDTO(i: Incident & { monitor: { name: string } }): IncidentDTO {
  const end = i.resolvedAt ?? null;
  return {
    id: i.id,
    monitorId: i.monitorId,
    monitorName: i.monitor.name,
    cause: i.cause,
    startedAt: i.startedAt.toISOString(),
    resolvedAt: iso(end),
    durationSeconds: end ? Math.round((end.getTime() - i.startedAt.getTime()) / 1000) : null,
  };
}

export function channelDTO(c: AlertChannel): AlertChannelDTO {
  return {
    id: c.id,
    type: c.type,
    name: c.name,
    config: (c.config ?? {}) as Record<string, string>,
    enabled: c.enabled,
    createdAt: c.createdAt.toISOString(),
  };
}

export function statusPageDTO(p: StatusPage & { monitors: Array<{ monitorId: string }> }): StatusPageDTO {
  return {
    id: p.id,
    slug: p.slug,
    title: p.title,
    description: p.description,
    monitorIds: p.monitors.map((m) => m.monitorId),
    createdAt: p.createdAt.toISOString(),
  };
}
