/** Allowed check intervals, in seconds. Kept small on purpose: each one is a product tier decision. */
export const CHECK_INTERVALS = [30, 60, 300] as const;
export type CheckInterval = (typeof CHECK_INTERVALS)[number];

/** A monitor is marked DOWN only after this many consecutive failed checks. */
export const FAILURE_THRESHOLD = 2;

/** Warn when a TLS certificate expires within this many days. */
export const SSL_WARNING_DAYS = 14;

/** Raw check results older than this are deleted (hourly rollups are kept). */
export const RAW_RETENTION_DAYS = 7;

export const MIN_TIMEOUT_MS = 1_000;
export const MAX_TIMEOUT_MS = 30_000;
export const DEFAULT_TIMEOUT_MS = 10_000;

/** Redis pub/sub channel the worker publishes realtime events to; the API relays them to sockets. */
export const REALTIME_CHANNEL = "pulse:events";

export const QUEUE_NAMES = {
  checks: "checks",
  alerts: "alerts",
  maintenance: "maintenance",
} as const;
