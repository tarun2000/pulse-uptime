import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, resetDb, signup, type TestApp } from "./helpers";

const FLAKY = "http://flaky:8080/health";
let t: TestApp;
beforeAll(async () => {
  t = await createTestApp({ FLAKY_URL: FLAKY, FLAKY_PUBLIC_URL: "https://flaky.example.com/", DEMO_EMAIL: "demo-live@test.pulse.dev" });
  await resetDb(t.prisma);
  await t.redis.flushdb();
});
afterAll(async () => t.close());

describe("public live demo", () => {
  it("is 404 until the demo monitor exists, and never exposes another user's monitor", async () => {
    expect((await t.app.inject({ method: "GET", url: "/public/live-demo" })).statusCode).toBe(404);
    // Same URL, but owned by someone else: must not be served.
    const stranger = await signup(t);
    await t.app.inject({ method: "POST", url: "/monitors", cookies: { pulse_at: stranger.cookies.pulse_at! }, payload: { name: "mine", url: FLAKY } });
    expect((await t.app.inject({ method: "GET", url: "/public/live-demo" })).statusCode).toBe(404);
  });

  it("returns the demo monitor's state, latest checks first, and the control URL", async () => {
    const demo = await signup(t, "demo-live@test.pulse.dev");
    const created = await t.app.inject({
      method: "POST",
      url: "/monitors",
      cookies: { pulse_at: demo.cookies.pulse_at! },
      payload: { name: "Flaky demo server", url: FLAKY, intervalSeconds: 30 },
    });
    const monitorId = created.json().monitor?.id ?? created.json().id;
    const now = Date.now();
    await t.prisma.checkResult.createMany({
      data: [
        { monitorId, checkedAt: new Date(now - 60_000), ok: true, statusCode: 200, responseTimeMs: 90 },
        { monitorId, checkedAt: new Date(now - 30_000), ok: false, statusCode: 503, error: "HTTP 503" },
      ],
    });
    await t.prisma.monitor.update({ where: { id: monitorId }, data: { status: "UP", consecutiveFailures: 1 } });

    const res = await t.app.inject({ method: "GET", url: "/public/live-demo" });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.monitor).toMatchObject({ name: "Flaky demo server", status: "UP", consecutiveFailures: 1, intervalSeconds: 30 });
    expect(body.checks.map((c: { ok: boolean }) => c.ok)).toEqual([false, true]);
    expect(body.openIncident).toBeNull();
    expect(body.controlUrl).toBe("https://flaky.example.com/_control");
    expect(JSON.stringify(body)).not.toContain("demo-live@");
  });
});

describe("demo-target proxy (all-in-one mode)", () => {
  it("passes responses through and drops the connection when the upstream drops it", async () => {
    const http = await import("node:http");
    const upstream = http.createServer((req, res) => {
      if (req.url === "/health") {
        res.writeHead(200, { "content-type": "text/plain", "access-control-allow-origin": "*" });
        res.end("ok");
      } else if (req.url === "/broken") {
        res.writeHead(503);
        res.end("bad");
      } else req.socket.destroy();
    });
    await new Promise<void>((r) => upstream.listen(0, "127.0.0.1", r));
    const port = (upstream.address() as { port: number }).port;
    const p = await createTestApp({ FLAKY_PROXY_TARGET: `http://127.0.0.1:${port}` });
    try {
      const ok = await p.app.inject({ method: "GET", url: "/demo-target/health" });
      expect(ok.statusCode).toBe(200);
      expect(ok.body).toBe("ok");
      expect(ok.headers["access-control-allow-origin"]).toBeUndefined();
      expect((await p.app.inject({ method: "GET", url: "/demo-target/broken" })).statusCode).toBe(503);
      await expect(p.app.inject({ method: "GET", url: "/demo-target/reset" })).rejects.toThrow();
    } finally {
      await p.close();
      upstream.close();
    }
  });

  it("is not mounted unless configured", async () => {
    expect((await t.app.inject({ method: "GET", url: "/demo-target/health" })).statusCode).toBe(404);
  });
});
