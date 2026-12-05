import { STATUS_CODES } from "node:http";
import { Agent, request } from "undici";
import { matchesStatus, validateMonitorUrl } from "@pulse/shared";
import { guardedLookup } from "./guarded-lookup";

export interface CheckTarget {
  url: string;
  method: "GET" | "HEAD";
  timeoutMs: number;
  expectedStatus: string;
  keyword: string | null;
}

export interface CheckOutcome {
  ok: boolean;
  statusCode: number | null;
  responseTimeMs: number;
  error: string | null;
}

const MAX_REDIRECTS = 5;
const MAX_BODY_BYTES = 1024 * 1024; // keyword search reads at most 1 MiB
const USER_AGENT = "PulseMonitor/1.0 (+https://github.com/pulse-uptime)";

/**
 * Perform one HTTP check. Never throws: every failure is turned into a CheckOutcome with a
 * human-readable reason, because "the site is down" is data, not an exception.
 *
 * Design notes:
 *  - A fresh Agent (connection pool) per check: we *want* to pay DNS + TCP + TLS each time,
 *    otherwise a reused keep-alive socket would hide a broken DNS record or expired cert.
 *  - Redirects are followed manually so every hop is re-validated against SSRF rules.
 *  - One overall deadline (AbortController) covers all redirect hops and the body read.
 */
export async function performCheck(target: CheckTarget, opts: { allowedHosts?: string[] } = {}): Promise<CheckOutcome> {
  const allowedHosts = opts.allowedHosts ?? [];
  const agent = new Agent({
    connect: { lookup: guardedLookup(allowedHosts), timeout: target.timeoutMs },
    keepAliveTimeout: 1,
    pipelining: 0,
  });
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), target.timeoutMs);
  const started = performance.now();
  const elapsed = () => Math.round(performance.now() - started);

  try {
    let url = target.url;
    for (let hop = 0; ; hop++) {
      const problem = validateMonitorUrl(url, allowedHosts);
      if (problem) return { ok: false, statusCode: null, responseTimeMs: elapsed(), error: `Blocked URL: ${problem}` };

      const res = await request(url, {
        method: target.method,
        dispatcher: agent,
        signal: controller.signal,
        headers: { "user-agent": USER_AGENT, accept: "*/*" },
        headersTimeout: target.timeoutMs,
        bodyTimeout: target.timeoutMs,
      });

      const location = res.headers.location;
      if (res.statusCode >= 300 && res.statusCode < 400 && location && !matchesStatus(target.expectedStatus, res.statusCode)) {
        await res.body.dump();
        if (hop >= MAX_REDIRECTS) {
          return { ok: false, statusCode: res.statusCode, responseTimeMs: elapsed(), error: `Too many redirects (> ${MAX_REDIRECTS})` };
        }
        url = new URL(Array.isArray(location) ? location[0]! : location, url).toString();
        continue;
      }

      let body = "";
      if (target.keyword && target.method === "GET") {
        body = await readLimited(res.body, MAX_BODY_BYTES);
      } else {
        await res.body.dump();
      }
      const responseTimeMs = elapsed();

      if (!matchesStatus(target.expectedStatus, res.statusCode)) {
        return {
          ok: false,
          statusCode: res.statusCode,
          responseTimeMs,
          error: `HTTP ${res.statusCode} ${STATUS_CODES[res.statusCode] ?? ""}`.trim(),
        };
      }
      if (target.keyword && target.method === "GET" && !body.includes(target.keyword)) {
        return { ok: false, statusCode: res.statusCode, responseTimeMs, error: `Keyword "${target.keyword}" not found in response` };
      }
      return { ok: true, statusCode: res.statusCode, responseTimeMs, error: null };
    }
  } catch (err) {
    return { ok: false, statusCode: null, responseTimeMs: elapsed(), error: describeError(err, target.timeoutMs, controller.signal.aborted) };
  } finally {
    clearTimeout(timer);
    agent.destroy().catch(() => undefined);
  }
}

async function readLimited(body: AsyncIterable<Buffer> & { destroy?: () => void }, limit: number): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of body) {
    chunks.push(chunk);
    size += chunk.length;
    if (size >= limit) {
      body.destroy?.();
      break;
    }
  }
  return Buffer.concat(chunks).toString("utf8");
}

const TLS_CODES = /^(CERT_|ERR_TLS|UNABLE_TO|DEPTH_ZERO|SELF_SIGNED|ERR_SSL|HOSTNAME_MISMATCH)/;

export function describeError(err: unknown, timeoutMs: number, aborted: boolean): string {
  const e = err as { code?: string; message?: string; name?: string; cause?: { code?: string; message?: string } };
  const code = e.code ?? e.cause?.code ?? "";
  if (aborted || e.name === "AbortError" || code === "UND_ERR_HEADERS_TIMEOUT" || code === "UND_ERR_BODY_TIMEOUT" || code === "UND_ERR_CONNECT_TIMEOUT") {
    return `Timeout after ${timeoutMs}ms`;
  }
  if (code === "SSRF_BLOCKED") return e.message ?? "Blocked: private address";
  if (code === "ENOTFOUND" || code === "EAI_AGAIN") return `DNS lookup failed (${code})`;
  if (code === "ECONNREFUSED") return "Connection refused";
  if (code === "ECONNRESET" || code === "UND_ERR_SOCKET") return "ECONNRESET: connection reset by peer";
  if (code === "EHOSTUNREACH" || code === "ENETUNREACH") return `Host unreachable (${code})`;
  if (TLS_CODES.test(code) || code === "ERR_TLS_CERT_ALTNAME_INVALID") return `TLS error: ${code}`;
  return (e.message || code || "Unknown error").slice(0, 300);
}
