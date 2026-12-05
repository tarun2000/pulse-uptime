/**
 * Browser API client.
 *  - Cookies carry the session (httpOnly; JS never sees tokens).
 *  - On a 401 it calls /auth/refresh once and retries. Concurrent 401s share one refresh.
 */
export const API_URL = "/api"; // proxied to the API by next.config rewrites (first-party cookies)
/** Socket.IO can't go through the proxy, so it connects to the API's public URL directly. */
export const REALTIME_URL = process.env.NEXT_PUBLIC_REALTIME_URL ?? "http://localhost:4000";

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public fields: Record<string, string> = {},
  ) {
    super(message);
  }
}

let refreshing: Promise<boolean> | null = null;

export function refreshSession(): Promise<boolean> {
  refreshing ??= fetch(`${API_URL}/auth/refresh`, { method: "POST", credentials: "include" })
    .then((r) => r.ok)
    .catch(() => false)
    .finally(() => {
      setTimeout(() => (refreshing = null), 0);
    });
  return refreshing;
}

type Options = { method?: string; body?: unknown; retry?: boolean; signal?: AbortSignal };

export async function api<T>(path: string, opts: Options = {}): Promise<T> {
  const res = await fetch(`${API_URL}${path}`, {
    method: opts.method ?? "GET",
    credentials: "include",
    headers: opts.body !== undefined ? { "content-type": "application/json" } : undefined,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    signal: opts.signal,
  });

  if (res.status === 401 && opts.retry !== false && !/^\/auth\/(login|signup|refresh|logout)/.test(path)) {
    if (await refreshSession()) return api<T>(path, { ...opts, retry: false });
    if (typeof window !== "undefined" && !window.location.pathname.startsWith("/login")) {
      window.location.href = `/login?next=${encodeURIComponent(window.location.pathname)}`;
    }
  }
  if (res.status === 204) return undefined as T;

  const data = (await res.json().catch(() => ({}))) as { message?: string; fields?: Record<string, string> };
  if (!res.ok) {
    if (res.status === 429) throw new ApiError(429, "Too many requests. Wait a moment and try again.");
    throw new ApiError(res.status, data.message ?? `Request failed (${res.status})`, data.fields ?? {});
  }
  return data as T;
}
