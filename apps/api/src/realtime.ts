import type { Server as HttpServer } from "node:http";
import { Redis } from "ioredis";
import { Server } from "socket.io";
import type { PrismaClient } from "@pulse/db";
import { REALTIME_CHANNEL, type RealtimeEvent } from "@pulse/shared";
import type { Env } from "./env";
import { invalidateStatusPagesFor } from "./lib/cache";
import { ACCESS_COOKIE, verifyAccessToken } from "./lib/tokens";

function readCookie(header: string | undefined, name: string): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return decodeURIComponent(v.join("="));
  }
  return undefined;
}

/**
 * Socket.IO fan-out.
 *
 * Worker -> Redis PUBLISH pulse:events -> every API instance SUBSCRIBEs -> each instance emits
 * to ITS OWN connected sockets in room `user:<id>` (io.local). Because every instance receives
 * every event, we don't need the Socket.IO Redis adapter and never double-deliver.
 */
export function attachRealtime(server: HttpServer, env: Env, redis: Redis, prisma: PrismaClient, log: { info: (o: object, m?: string) => void; error: (o: object, m?: string) => void }) {
  const io = new Server(server, {
    cors: { origin: [env.APP_URL], credentials: true },
    serveClient: false,
  });

  io.use((socket, next) => {
    const token = readCookie(socket.handshake.headers.cookie, ACCESS_COOKIE) ?? (socket.handshake.auth?.token as string | undefined);
    const claims = token ? verifyAccessToken(env, token) : null;
    if (!claims) return next(new Error("unauthorized"));
    socket.data.userId = claims.sub;
    next();
  });

  io.on("connection", (socket) => {
    void socket.join(`user:${socket.data.userId as string}`);
  });

  const sub = new Redis(redis.options); // a subscribed connection can't run other commands
  void sub.subscribe(REALTIME_CHANNEL);
  sub.on("message", (_channel, raw) => {
    let event: RealtimeEvent;
    try {
      event = JSON.parse(raw) as RealtimeEvent;
    } catch {
      return;
    }
    io.local.to(`user:${event.userId}`).emit(event.type, event);
    if (event.type === "incident.opened" || event.type === "incident.resolved") {
      invalidateStatusPagesFor(prisma, redis, [event.monitorId]).catch((err) => log.error({ err }, "cache invalidation failed"));
    }
  });

  log.info({}, "realtime: subscribed to " + REALTIME_CHANNEL);
  return {
    io,
    async close() {
      await sub.quit();
      await new Promise<void>((resolve) => io.close(() => resolve()));
    },
  };
}
