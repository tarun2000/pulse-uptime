import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, resetDb, signup, uniqueEmail, type TestApp } from "./helpers";

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp();
  await resetDb(t.prisma);
  await t.redis.flushdb();
});
afterAll(async () => t.close());

const cookieMap = (res: { cookies: Array<{ name: string; value: string }> }) =>
  Object.fromEntries(res.cookies.map((c) => [c.name, c.value]));

describe("auth", () => {
  it("signs up, sets httpOnly cookies and creates a default email channel", async () => {
    const email = uniqueEmail();
    const res = await t.app.inject({ method: "POST", url: "/auth/signup", payload: { name: "A", email, password: "password123" } });
    expect(res.statusCode).toBe(201);
    const at = res.cookies.find((c) => c.name === "pulse_at");
    const rt = res.cookies.find((c) => c.name === "pulse_rt");
    expect(at?.httpOnly).toBe(true);
    expect(rt?.httpOnly).toBe(true);
    expect(at?.sameSite).toBe("Lax");

    const me = await t.app.inject({ method: "GET", url: "/auth/me", cookies: { pulse_at: at!.value } });
    expect(me.json().user.email).toBe(email);

    const channels = await t.app.inject({ method: "GET", url: "/alert-channels", cookies: { pulse_at: at!.value } });
    expect(channels.json().items).toMatchObject([{ type: "EMAIL", config: { email } }]);
  });

  it("rejects duplicate emails and weak passwords", async () => {
    const { email } = await signup(t);
    const dup = await t.app.inject({ method: "POST", url: "/auth/signup", payload: { name: "B", email, password: "password123" } });
    expect(dup.statusCode).toBe(409);
    const weak = await t.app.inject({ method: "POST", url: "/auth/signup", payload: { name: "B", email: uniqueEmail(), password: "short" } });
    expect(weak.statusCode).toBe(400);
    expect(weak.json().fields.password).toBeDefined();
  });

  it("logs in with correct credentials only", async () => {
    const { email } = await signup(t);
    const bad = await t.app.inject({ method: "POST", url: "/auth/login", payload: { email, password: "wrong-password" } });
    expect(bad.statusCode).toBe(401);
    const missing = await t.app.inject({ method: "POST", url: "/auth/login", payload: { email: uniqueEmail(), password: "x" } });
    expect(missing.statusCode).toBe(401);
    expect(missing.json().message).toBe(bad.json().message); // no user enumeration
    const ok = await t.app.inject({ method: "POST", url: "/auth/login", payload: { email, password: "correct-horse" } });
    expect(ok.statusCode).toBe(200);
  });

  it("protects routes without a valid token", async () => {
    expect((await t.app.inject({ method: "GET", url: "/monitors" })).statusCode).toBe(401);
    const forged = await t.app.inject({ method: "GET", url: "/monitors", cookies: { pulse_at: "eyJhbGciOiJub25lIn0.e30." } });
    expect(forged.statusCode).toBe(401);
  });

  it("rotates refresh tokens and detects reuse of a rotated token", async () => {
    const { cookies } = await signup(t);
    const first = await t.app.inject({ method: "POST", url: "/auth/refresh", cookies: { pulse_rt: cookies.pulse_rt! } });
    expect(first.statusCode).toBe(200);
    const rotated = cookieMap(first).pulse_rt!;
    expect(rotated).toBeDefined();
    expect(rotated).not.toBe(cookies.pulse_rt);

    // Within the grace window an immediate replay (e.g. a second tab) is tolerated...
    const graceful = await t.app.inject({ method: "POST", url: "/auth/refresh", cookies: { pulse_rt: cookies.pulse_rt! } });
    expect(graceful.statusCode).toBe(200);

    // ...but after it, replaying the old token revokes the entire family.
    await t.prisma.refreshToken.updateMany({ where: { replacedBy: { not: null } }, data: { revokedAt: new Date(Date.now() - 60_000) } });
    const replay = await t.app.inject({ method: "POST", url: "/auth/refresh", cookies: { pulse_rt: cookies.pulse_rt! } });
    expect(replay.statusCode).toBe(401);
    const afterTheft = await t.app.inject({ method: "POST", url: "/auth/refresh", cookies: { pulse_rt: rotated } });
    expect(afterTheft.statusCode).toBe(401);
  });

  it("treats a valid token for a deleted account as signed out", async () => {
    const { cookies, user } = await signup(t);
    await t.prisma.user.delete({ where: { id: user.id } });
    const me = await t.app.inject({ method: "GET", url: "/auth/me", cookies: { pulse_at: cookies.pulse_at! } });
    expect(me.statusCode).toBe(401);
    const refresh = await t.app.inject({ method: "POST", url: "/auth/refresh", cookies: { pulse_rt: cookies.pulse_rt! } });
    expect(refresh.statusCode).toBe(401);
  });

  it("logout revokes the refresh token", async () => {
    const { cookies } = await signup(t);
    const out = await t.app.inject({ method: "POST", url: "/auth/logout", cookies: { pulse_rt: cookies.pulse_rt! } });
    expect(out.statusCode).toBe(200);
    const again = await t.app.inject({ method: "POST", url: "/auth/refresh", cookies: { pulse_rt: cookies.pulse_rt! } });
    expect(again.statusCode).toBe(401);
  });

  it("rate limits auth endpoints", async () => {
    const limited = await (await import("./helpers")).createTestApp({ AUTH_RATE_LIMIT_MAX: "3" });
    try {
      await limited.redis.flushdb();
      const codes: number[] = [];
      for (let i = 0; i < 5; i++) {
        const r = await limited.app.inject({ method: "POST", url: "/auth/login", payload: { email: "x@y.dev", password: "nope" } });
        codes.push(r.statusCode);
      }
      expect(codes.slice(0, 3)).toEqual([401, 401, 401]);
      expect(codes.slice(3)).toEqual([429, 429]);
    } finally {
      await limited.redis.flushdb();
      await limited.close();
    }
  });
  it("issues a short-lived socket token only to signed-in users", async () => {
    const { cookies, user } = await signup(t);
    const anon = await t.app.inject({ method: "GET", url: "/auth/socket-token" });
    expect(anon.statusCode).toBe(401);
    const res = await t.app.inject({ method: "GET", url: "/auth/socket-token", cookies: { pulse_at: cookies.pulse_at! } });
    expect(res.statusCode).toBe(200);
    const [, payload] = (res.json().token as string).split(".");
    const claims = JSON.parse(Buffer.from(payload!, "base64url").toString()) as { sub: string; exp: number; iat: number };
    expect(claims.sub).toBe(user.id);
    expect(claims.exp - claims.iat).toBe(120);
  });

  it("keeps the demo account read-only when DEMO_READ_ONLY is on", async () => {
    const demo = await (await import("./helpers")).createTestApp({ DEMO_READ_ONLY: "true", DEMO_EMAIL: "demo-ro@test.pulse.dev" });
    try {
      const { cookies } = await signup(demo, "demo-ro@test.pulse.dev");
      const me = await demo.app.inject({ method: "GET", url: "/auth/me", cookies: { pulse_at: cookies.pulse_at! } });
      expect(me.json().user.readOnly).toBe(true);
      const list = await demo.app.inject({ method: "GET", url: "/monitors", cookies: { pulse_at: cookies.pulse_at! } });
      expect(list.statusCode).toBe(200);
      const create = await demo.app.inject({
        method: "POST",
        url: "/monitors",
        cookies: { pulse_at: cookies.pulse_at! },
        payload: { name: "x", url: "https://example.com" },
      });
      expect(create.statusCode).toBe(403);
      expect(create.json().message).toMatch(/read-only/);

      const other = await signup(demo);
      const ok = await demo.app.inject({
        method: "POST",
        url: "/monitors",
        cookies: { pulse_at: other.cookies.pulse_at! },
        payload: { name: "x", url: "https://example.com" },
      });
      expect(ok.statusCode).toBe(201);
    } finally {
      await demo.close();
    }
  });
});
