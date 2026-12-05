/** Formatting helpers shared by the web app, emails and the status page. */

export function formatDuration(totalSeconds: number): string {
  const s = Math.max(0, Math.round(totalSeconds));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${s % 60}s`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ${m % 60}m`;
  const d = Math.floor(h / 24);
  return `${d}d ${h % 24}h`;
}

export function formatUptime(pct: number | null | undefined, digits = 2): string {
  if (pct === null || pct === undefined || Number.isNaN(pct)) return "—";
  if (pct >= 100) return "100%";
  // Never round 99.996 up to 100.00: an outage must stay visible.
  const factor = 10 ** digits;
  return `${(Math.floor(pct * factor) / factor).toFixed(digits)}%`;
}

export function formatMs(ms: number | null | undefined): string {
  if (ms === null || ms === undefined) return "—";
  if (ms >= 1000) return `${(ms / 1000).toFixed(2)}s`;
  return `${Math.round(ms)}ms`;
}

export function intervalLabel(seconds: number): string {
  return seconds < 60 ? `${seconds}s` : `${seconds / 60}m`;
}

/** Uptime percentage from counts. Returns null when there is no data. */
export function uptimePct(up: number, total: number): number | null {
  if (total <= 0) return null;
  return (up / total) * 100;
}
