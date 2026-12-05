import bcrypt from "bcryptjs";
import type { FastifyInstance, FastifyReply } from "fastify";
import { loginSchema, signupSchema, type PublicUser } from "@pulse/shared";
import type { AppContext } from "../context";
import { conflict, unauthorized } from "../lib/errors";
import {
  ACCESS_COOKIE,
  REFRESH_COOKIE,
  accessTokenMaxAge,
  issueRefreshToken,
  revokeRefreshFamily,
  rotateRefreshToken,
  signAccessToken,
} from "../lib/tokens";
import { makeAuthenticate } from "../plugins/auth";

// Used to keep login timing identical whether or not the email exists (no user enumeration).
const DUMMY_HASH = bcrypt.hashSync("pulse-timing-equaliser", 12);


export async function authRoutes(app: FastifyInstance, ctx: AppContext) {
  const { env, prisma } = ctx;
  const toPublicUser = (u: { id: string; email: string; name: string; createdAt: Date }): PublicUser => ({
    id: u.id,
    email: u.email,
    name: u.name,
    createdAt: u.createdAt.toISOString(),
    readOnly: env.DEMO_READ_ONLY && u.email === env.DEMO_EMAIL,
  });
  const accessMaxAge = accessTokenMaxAge(env);
  const cookieBase = { httpOnly: true, sameSite: "lax" as const, secure: env.COOKIE_SECURE, path: "/" };
  const authRateLimit = { rateLimit: { max: env.AUTH_RATE_LIMIT_MAX, timeWindow: "1 minute" } };

  async function setSession(reply: FastifyReply, userId: string, refresh?: { token: string; expiresAt: Date }) {
    reply.setCookie(ACCESS_COOKIE, signAccessToken(env, userId), { ...cookieBase, maxAge: accessMaxAge });
    if (refresh) reply.setCookie(REFRESH_COOKIE, refresh.token, { ...cookieBase, expires: refresh.expiresAt });
  }
  function clearSession(reply: FastifyReply) {
    reply.clearCookie(ACCESS_COOKIE, cookieBase);
    reply.clearCookie(REFRESH_COOKIE, cookieBase);
  }

  app.post("/auth/signup", { config: authRateLimit }, async (req, reply) => {
    const input = signupSchema.parse(req.body);
    const exists = await prisma.user.findUnique({ where: { email: input.email } });
    if (exists) throw conflict("An account with this email already exists", { email: "Already registered" });

    const user = await prisma.user.create({
      data: {
        email: input.email,
        name: input.name,
        passwordHash: await bcrypt.hash(input.password, 12),
        // Every account starts with an email channel so alerts work out of the box.
        alertChannels: { create: { type: "EMAIL", name: "My email", config: { email: input.email } } },
      },
    });
    const refresh = await issueRefreshToken(prisma, env, user.id, { userAgent: req.headers["user-agent"] });
    await setSession(reply, user.id, refresh);
    return reply.code(201).send({ user: toPublicUser(user) });
  });

  app.post("/auth/login", { config: authRateLimit }, async (req, reply) => {
    const input = loginSchema.parse(req.body);
    const user = await prisma.user.findUnique({ where: { email: input.email } });
    const ok = await bcrypt.compare(input.password, user?.passwordHash ?? DUMMY_HASH);
    if (!user || !ok) throw unauthorized("Invalid email or password");
    const refresh = await issueRefreshToken(prisma, env, user.id, { userAgent: req.headers["user-agent"] });
    await setSession(reply, user.id, refresh);
    return { user: toPublicUser(user) };
  });

  app.post("/auth/refresh", { config: authRateLimit }, async (req, reply) => {
    const presented = req.cookies[REFRESH_COOKIE];
    if (!presented) throw unauthorized("No refresh token");
    const result = await rotateRefreshToken(prisma, env, presented, req.headers["user-agent"]);
    if (result.kind === "invalid" || result.kind === "reused") {
      if (result.kind === "reused") req.log.warn("refresh token reuse detected; family revoked");
      clearSession(reply);
      throw unauthorized("Session expired");
    }
    await setSession(reply, result.userId, result.kind === "rotated" ? result : undefined);
    return { ok: true };
  });

  app.post("/auth/logout", async (req, reply) => {
    const presented = req.cookies[REFRESH_COOKIE];
    if (presented) await revokeRefreshFamily(prisma, presented);
    clearSession(reply);
    return { ok: true };
  });

  /**
   * The web app talks to the API through its own origin (a same-site proxy), so session cookies
   * are first-party. WebSockets can't go through that proxy, so the socket connects to the API
   * directly and authenticates with this short-lived token, fetched through the proxy.
   */
  app.get("/auth/socket-token", { onRequest: makeAuthenticate(env) }, async (req) => {
    return { token: signAccessToken(env, req.userId, "2m") };
  });

  app.get("/auth/me", { onRequest: makeAuthenticate(env) }, async (req) => {
    const user = await prisma.user.findUnique({ where: { id: req.userId } });
    if (!user) throw unauthorized("Account no longer exists"); // valid JWT, deleted user
    return { user: toPublicUser(user) };
  });
}
