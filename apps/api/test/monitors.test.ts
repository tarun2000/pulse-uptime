import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, resetDb, signup, type TestApp } from "./helpers";

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp();
  await resetDb(t.prisma);
  await t.redis.flushdb();
});
afterAll(async () => t.close());

const valid = { name: "Example", url: "https://example.com", intervalSeconds: 60 };

describe("monitors", () => {
  it("creates, lists, updates, pauses, resumes and deletes", async () => {
    const { cookies } = await signup(t);
    const created = await t.app.inject({ method: "POST", url: "/monitors", cookies, payload: valid });
    expect(created.statusCode).toBe(201);
    const m = created.json().monitor;
    expect(m).toMatchObject({ name: "Example", method: "GET", expectedStatus: "200-299", status: "PENDING", timeoutMs: 10000 });

    const list = await t.app.inject({ method: "GET", url: "/monitors", cookies });
    expect(list.json().items).toHaveLength(1);

    const patched = await t.app.inject({ method: "PATCH", url: `/monitors/${m.id}`, cookies, payload: { name: "Renamed", intervalSeconds: 300 } });
    expect(patched.json().monitor).toMatchObject({ name: "Renamed", intervalSeconds: 300 });

    const paused = await t.app.inject({ method: "POST", url: `/monitors/${m.id}/pause`, cookies });
    expect(paused.json().monitor).toMatchObject({ isPaused: true, status: "PAUSED" });
    const resumed = await t.app.inject({ method: "POST", url: `/monitors/${m.id}/resume`, cookies });
    expect(resumed.json().monitor).toMatchObject({ isPaused: false, status: "PENDING" });

    expect((await t.app.inject({ method: "DELETE", url: `/monitors/${m.id}`, cookies })).statusCode).toBe(204);
    expect((await t.app.inject({ method: "GET", url: `/monitors/${m.id}`, cookies })).statusCode).toBe(404);
  });

  it("isolates tenants: another user can't see or touch your monitors", async () => {
    const alice = await signup(t);
    const bob = await signup(t);
    const m = (await t.app.inject({ method: "POST", url: "/monitors", cookies: alice.cookies, payload: valid })).json().monitor;

    expect((await t.app.inject({ method: "GET", url: "/monitors", cookies: bob.cookies })).json().items).toEqual([]);
    for (const [method, url] of [
      ["GET", `/monitors/${m.id}`],
      ["PATCH", `/monitors/${m.id}`],
      ["DELETE", `/monitors/${m.id}`],
      ["POST", `/monitors/${m.id}/pause`],
      ["GET", `/monitors/${m.id}/checks`],
      ["GET", `/monitors/${m.id}/stats`],
    ] as const) {
      const res = await t.app.inject({ method, url, cookies: bob.cookies, payload: method === "PATCH" ? { name: "pwned" } : undefined });
      expect(res.statusCode, `${method} ${url}`).toBe(404);
    }
    const still = await t.app.inject({ method: "GET", url: `/monitors/${m.id}`, cookies: alice.cookies });
    expect(still.json().monitor.name).toBe("Example");
  });

  it.each([
    "http://localhost:8080",
    "http://127.0.0.1/admin",
    "http://169.254.169.254/latest/meta-data/",
    "http://10.0.0.5",
    "http://[::1]:3000",
    "file:///etc/passwd",
  ])("blocks SSRF target %s", async (url) => {
    const { cookies } = await signup(t);
    const res = await t.app.inject({ method: "POST", url: "/monitors", cookies, payload: { ...valid, url } });
    expect(res.statusCode).toBe(400);
  });

  it("validates fields", async () => {
    const { cookies } = await signup(t);
    const cases: Array<[Record<string, unknown>, string]> = [
      [{ intervalSeconds: 45 }, "intervalSeconds"],
      [{ timeoutMs: 40_000 }, "timeoutMs"],
      [{ intervalSeconds: 30, timeoutMs: 30_000 }, "timeoutMs"],
      [{ expectedStatus: "2xx" }, "expectedStatus"],
      [{ method: "HEAD", keyword: "hello" }, "keyword"],
    ];
    for (const [patch, field] of cases) {
      const res = await t.app.inject({ method: "POST", url: "/monitors", cookies, payload: { ...valid, ...patch } });
      expect(res.statusCode, JSON.stringify(patch)).toBe(400);
      expect(res.json().fields[field], JSON.stringify(res.json())).toBeDefined();
    }
  });

  it("paginates check results with a keyset cursor", async () => {
    const { cookies } = await signup(t);
    const m = (await t.app.inject({ method: "POST", url: "/monitors", cookies, payload: valid })).json().monitor;
    const base = Date.now() - 3_600_000;
    await t.prisma.checkResult.createMany({
      data: Array.from({ length: 30 }, (_, i) => ({
        monitorId: m.id,
        checkedAt: new Date(base + i * 60_000),
        ok: i % 10 !== 0,
        statusCode: 200,
        responseTimeMs: 100 + i,
      })),
    });
    const seen: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const url: string = `/monitors/${m.id}/checks?limit=12${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`;
      const page = (await t.app.inject({ method: "GET", url, cookies })).json();
      seen.push(...page.items.map((c: { id: string }) => c.id));
      cursor = page.nextCursor;
      pages++;
    } while (cursor);
    expect(pages).toBe(3);
    expect(new Set(seen).size).toBe(30);

    const failed = (await t.app.inject({ method: "GET", url: `/monitors/${m.id}/checks?status=failed`, cookies })).json();
    expect(failed.items).toHaveLength(3);

    const stats = (await t.app.inject({ method: "GET", url: `/monitors/${m.id}/stats?range=24h`, cookies })).json();
    expect(stats.totalChecks).toBe(30);
    expect(stats.uptime).toBeCloseTo(90);
    expect(stats.series.length).toBeGreaterThan(0);
  });
});

describe("public status pages", () => {
  it("serves a cached public page without auth and never leaks URLs", async () => {
    const { cookies } = await signup(t);
    const m = (await t.app.inject({ method: "POST", url: "/monitors", cookies, payload: { ...valid, url: "https://secret.example.com/internal" } })).json().monitor;
    const slug = `acme-${Date.now()}`;
    const created = await t.app.inject({ method: "POST", url: "/status-pages", cookies, payload: { title: "Acme", slug, monitorIds: [m.id] } });
    expect(created.statusCode).toBe(201);

    const first = await t.app.inject({ method: "GET", url: `/public/status/${slug}` });
    expect(first.statusCode).toBe(200);
    expect(first.headers["x-cache"]).toBe("MISS");
    expect(first.json().monitors).toHaveLength(1);
    expect(first.json().monitors[0].bars).toHaveLength(90);
    expect(first.body).not.toContain("secret.example.com");

    const second = await t.app.inject({ method: "GET", url: `/public/status/${slug}` });
    expect(second.headers["x-cache"]).toBe("HIT");

    expect((await t.app.inject({ method: "GET", url: "/public/status/does-not-exist" })).statusCode).toBe(404);
  });

  it("rejects monitors owned by someone else and duplicate slugs", async () => {
    const alice = await signup(t);
    const bob = await signup(t);
    const m = (await t.app.inject({ method: "POST", url: "/monitors", cookies: alice.cookies, payload: valid })).json().monitor;
    const steal = await t.app.inject({ method: "POST", url: "/status-pages", cookies: bob.cookies, payload: { title: "x", slug: `x-${Date.now()}`, monitorIds: [m.id] } });
    expect(steal.statusCode).toBe(400);
    const slug = `dup-${Date.now()}`;
    await t.app.inject({ method: "POST", url: "/status-pages", cookies: alice.cookies, payload: { title: "a", slug } });
    const dup = await t.app.inject({ method: "POST", url: "/status-pages", cookies: bob.cookies, payload: { title: "b", slug } });
    expect(dup.statusCode).toBe(409);
  });
});
