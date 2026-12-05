import type { FastifyReply, FastifyRequest } from "fastify";
import type { Env } from "../env";
import { unauthorized } from "../lib/errors";
import { ACCESS_COOKIE, verifyAccessToken } from "../lib/tokens";

declare module "fastify" {
  interface FastifyRequest {
    userId: string;
  }
}

/** onRequest hook for protected route scopes: verifies the access-token cookie. */
export function makeAuthenticate(env: Env) {
  return async function authenticate(req: FastifyRequest, _reply: FastifyReply) {
    const token = req.cookies[ACCESS_COOKIE];
    // Also accept a Bearer token: handy for curl/scripts and API clients.
    const bearer = req.headers.authorization?.startsWith("Bearer ") ? req.headers.authorization.slice(7) : undefined;
    const claims = verifyAccessToken(env, token ?? bearer ?? "");
    if (!claims) throw unauthorized();
    req.userId = claims.sub;
  };
}
