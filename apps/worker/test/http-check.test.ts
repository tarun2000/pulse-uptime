import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { performCheck, type CheckTarget } from "../src/check/http-check";

let server: http.Server;
let base: string;

beforeAll(async () => {
  server = http.createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://x");
    switch (url.pathname) {
      case "/ok":
        res.writeHead(200, { "content-type": "text/html" });
        return res.end("<h1>All systems operational</h1>");
      case "/error":
        res.writeHead(500);
        return res.end("boom");
      case "/slow":
        return setTimeout(() => res.end("late"), 2000);
      case "/redirect":
        res.writeHead(302, { location: "/ok" });
        return res.end();
      case "/redirect-private":
        res.writeHead(302, { location: "http://127.0.0.2:1/" });
        return res.end();
      case "/loop":
        res.writeHead(302, { location: "/loop" });
        return res.end();
      case "/reset":
        return req.socket.destroy();
      case "/head":
        res.writeHead(req.method === "HEAD" ? 204 : 405);
        return res.end();
      default:
        res.writeHead(404);
        res.end();
    }
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://localhost:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));

const target = (path: string, extra: Partial<CheckTarget> = {}): CheckTarget => ({
  url: base + path,
  method: "GET",
  timeoutMs: 1000,
  expectedStatus: "200-299",
  keyword: null,
  ...extra,
});
// The test server is on localhost, which is private: allow it explicitly, like the docker "flaky" host.
const allow = { allowedHosts: ["localhost"] };

describe("performCheck", () => {
  it("passes on 2xx and measures response time", async () => {
    const r = await performCheck(target("/ok"), allow);
    expect(r).toMatchObject({ ok: true, statusCode: 200, error: null });
    expect(r.responseTimeMs).toBeGreaterThanOrEqual(0);
  });

  it("fails on unexpected status with a readable reason", async () => {
    const r = await performCheck(target("/error"), allow);
    expect(r).toMatchObject({ ok: false, statusCode: 500, error: "HTTP 500 Internal Server Error" });
  });

  it("respects custom expected status codes", async () => {
    expect((await performCheck(target("/error", { expectedStatus: "500" }), allow)).ok).toBe(true);
    expect((await performCheck(target("/missing", { expectedStatus: "200-299,404" }), allow)).ok).toBe(true);
  });

  it("times out", async () => {
    const r = await performCheck(target("/slow", { timeoutMs: 300 }), allow);
    expect(r.ok).toBe(false);
    expect(r.error).toBe("Timeout after 300ms");
    expect(r.responseTimeMs).toBeLessThan(1500);
  });

  it("checks keywords", async () => {
    expect((await performCheck(target("/ok", { keyword: "operational" }), allow)).ok).toBe(true);
    const missing = await performCheck(target("/ok", { keyword: "degraded" }), allow);
    expect(missing).toMatchObject({ ok: false, statusCode: 200, error: 'Keyword "degraded" not found in response' });
  });

  it("supports HEAD", async () => {
    expect((await performCheck(target("/head", { method: "HEAD" }), allow)).ok).toBe(true);
  });

  it("follows redirects", async () => {
    expect(await performCheck(target("/redirect"), allow)).toMatchObject({ ok: true, statusCode: 200 });
  });

  it("does not follow a redirect when the 3xx itself is expected", async () => {
    expect(await performCheck(target("/redirect", { expectedStatus: "302" }), allow)).toMatchObject({ ok: true, statusCode: 302 });
  });

  it("stops redirect loops", async () => {
    const r = await performCheck(target("/loop"), allow);
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/Too many redirects/);
  });

  it("re-validates redirect targets (SSRF via redirect)", async () => {
    const r = await performCheck(target("/redirect-private"), allow);
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/Blocked URL/);
  });

  it("blocks hostnames that resolve to private IPs at connect time", async () => {
    // Same server, but "localhost" is not allow-listed this time. The URL-level check stops
    // the literal name; use a public-looking name that resolves to loopback to hit the DNS guard.
    const r = await performCheck({ ...target("/ok"), url: base.replace("localhost", "localtest.me") + "/ok" }, { allowedHosts: [] });
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/Blocked|DNS lookup failed/);
  });

  it("reports connection errors", async () => {
    const refused = await performCheck({ ...target("/"), url: "http://localhost:1/" }, allow);
    expect(refused).toMatchObject({ ok: false, error: "Connection refused" });
    const reset = await performCheck(target("/reset"), allow);
    expect(reset.ok).toBe(false);
    expect(reset.error).toMatch(/ECONNRESET|socket|closed/i);
  });
});
