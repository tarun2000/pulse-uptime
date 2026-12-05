import cookie from "@fastify/cookie";
import cors from "@fastify/cors";
import helmet from "@fastify/helmet";
import rateLimit from "@fastify/rate-limit";
import Fastify, { type FastifyInstance, type FastifyServerOptions } from "fastify";
import { ZodError } from "zod";
import { Prisma } from "@pulse/db";
import type { AppContext } from "./context";
import { HttpError, forbidden } from "./lib/errors";
import { makeAuthenticate } from "./plugins/auth";
import { authRoutes } from "./routes/auth";
import { channelRoutes } from "./routes/channels";
import { incidentRoutes } from "./routes/incidents";
import { liveDemoRoutes } from "./routes/live-demo";
import { monitorRoutes } from "./routes/monitors";
import { publicRoutes, statusPageRoutes } from "./routes/status-pages";

export async function buildApp(ctx: AppContext, opts: FastifyServerOptions = {}): Promise<FastifyInstance> {
  const { env, redis, prisma } = ctx;
  const app = Fastify({
    logger:
      env.NODE_ENV === "test"
        ? false
        : {
            level: env.LOG_LEVEL,
            ...(env.NODE_ENV === "development" ? { transport: { target: "pino-pretty", options: { singleLine: true } } } : {}),
            redact: ["req.headers.cookie", "req.headers.authorization"],
          },
    bodyLimit: 64 * 1024,
    trustProxy: env.TRUST_PROXY,
    ...opts,
  });

  await app.register(helmet, { contentSecurityPolicy: false });
  await app.register(cors, {
    origin: [env.APP_URL],
    credentials: true,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  });
  await app.register(cookie);
  // Redis-backed so limits hold across multiple API instances.
  await app.register(rateLimit, {
    global: true,
    max: env.RATE_LIMIT_MAX,
    timeWindow: "1 minute",
    redis,
    nameSpace: "pulse:ratelimit:",
    skipOnError: true, // if Redis hiccups, fail open rather than taking the API down
  });

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof ZodError) {
      const fields: Record<string, string> = {};
      for (const issue of err.issues) {
        const key = issue.path.join(".") || "_";
        fields[key] ??= issue.message;
      }
      return reply.code(400).send({ error: "validation_error", message: err.issues[0]?.message ?? "Invalid input", fields });
    }
    if (err instanceof HttpError) {
      return reply.code(err.statusCode).send({ error: err.code, message: err.message, fields: err.fields });
    }
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      return reply.code(409).send({ error: "conflict", message: "Already exists" });
    }
    const { statusCode: status, message } = err as { statusCode?: number; message?: string };
    if (status && status < 500) {
      return reply.code(status).send({ error: "request_error", message: message ?? "Bad request" });
    }
    req.log.error({ err }, "unhandled error");
    return reply.code(500).send({ error: "internal_error", message: "Something went wrong" });
  });

  app.get("/health", { config: { rateLimit: false } }, async () => {
    await prisma.$queryRaw`SELECT 1`;
    await redis.ping();
    return { ok: true };
  });

  await app.register(async (pub) => {
    await authRoutes(pub, ctx);
    await publicRoutes(pub, ctx);
    await liveDemoRoutes(pub, ctx);
  });

  // Everything below requires a valid access token.
  await app.register(async (secure) => {
    secure.decorateRequest("userId", "");
    secure.addHook("onRequest", makeAuthenticate(env));
    if (env.DEMO_READ_ONLY) {
      // On the public demo, anyone can sign in as the demo user, so it must not be able to change anything.
      secure.addHook("preHandler", async (req) => {
        if (req.method === "GET" || req.method === "HEAD") return;
        const user = await prisma.user.findUnique({ where: { id: req.userId }, select: { email: true } });
        if (user?.email === env.DEMO_EMAIL) throw forbidden("The demo account is read-only. Create a free account to add your own monitors.");
      });
    }
    await monitorRoutes(secure, ctx);
    await incidentRoutes(secure, ctx);
    await channelRoutes(secure, ctx);
    await statusPageRoutes(secure, ctx);
  });

  return app;
}
