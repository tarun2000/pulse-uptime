import { createHash, randomBytes } from "node:crypto";
import jwt from "jsonwebtoken";
import type { PrismaClient } from "@pulse/db";
import type { Env } from "../env";

export const ACCESS_COOKIE = "pulse_at";
export const REFRESH_COOKIE = "pulse_rt";

/** A refresh that races another tab's refresh within this window is treated as benign. */
const REUSE_GRACE_MS = 20_000;

export interface AccessClaims {
  sub: string;
}

export function signAccessToken(env: Env, userId: string, ttl: string = env.ACCESS_TOKEN_TTL): string {
  return jwt.sign({}, env.JWT_SECRET, {
    subject: userId,
    expiresIn: ttl as jwt.SignOptions["expiresIn"],
    algorithm: "HS256",
    issuer: "pulse",
  });
}

export function verifyAccessToken(env: Env, token: string): AccessClaims | null {
  try {
    const payload = jwt.verify(token, env.JWT_SECRET, { algorithms: ["HS256"], issuer: "pulse" });
    if (typeof payload === "string" || !payload.sub) return null;
    return { sub: payload.sub };
  } catch {
    return null;
  }
}

/** Access-token lifetime in seconds, derived from the JWT itself so cookie and token agree. */
export function accessTokenMaxAge(env: Env): number {
  const token = signAccessToken(env, "probe");
  const decoded = jwt.decode(token) as { exp: number; iat: number };
  return decoded.exp - decoded.iat;
}

const hash = (token: string) => createHash("sha256").update(token).digest("hex");

export async function issueRefreshToken(
  prisma: PrismaClient,
  env: Env,
  userId: string,
  opts: { familyId?: string; userAgent?: string } = {},
): Promise<{ token: string; id: string; expiresAt: Date }> {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + env.REFRESH_TOKEN_TTL_DAYS * 86_400_000);
  const row = await prisma.refreshToken.create({
    data: {
      userId,
      tokenHash: hash(token),
      familyId: opts.familyId ?? randomBytes(12).toString("hex"),
      expiresAt,
      userAgent: opts.userAgent?.slice(0, 255),
    },
  });
  return { token, id: row.id, expiresAt };
}

export type RotateResult =
  | { kind: "rotated"; userId: string; token: string; expiresAt: Date }
  | { kind: "grace"; userId: string } // concurrent refresh from another tab: new access token only
  | { kind: "invalid" }
  | { kind: "reused" }; // a rotated token was replayed: the whole family is revoked

/**
 * Refresh-token rotation with reuse detection.
 *
 *  - Every successful refresh revokes the presented token and issues a new one in the same family.
 *  - If an already-rotated token is presented again (outside a short grace window), someone is
 *    replaying a stolen token: revoke every token in the family, forcing a fresh login.
 *  - The grace window exists because two browser tabs can legitimately refresh at the same time.
 */
export async function rotateRefreshToken(
  prisma: PrismaClient,
  env: Env,
  presented: string,
  userAgent?: string,
): Promise<RotateResult> {
  const row = await prisma.refreshToken.findUnique({ where: { tokenHash: hash(presented) } });
  if (!row || row.expiresAt < new Date()) return { kind: "invalid" };

  if (row.revokedAt) {
    if (row.replacedBy && Date.now() - row.revokedAt.getTime() < REUSE_GRACE_MS) {
      return { kind: "grace", userId: row.userId };
    }
    await prisma.refreshToken.updateMany({
      where: { familyId: row.familyId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    return { kind: "reused" };
  }

  // Conditional update = optimistic lock: only one concurrent request can win the rotation.
  const next = await issueRefreshToken(prisma, env, row.userId, { familyId: row.familyId, userAgent });
  const claimed = await prisma.refreshToken.updateMany({
    where: { id: row.id, revokedAt: null },
    data: { revokedAt: new Date(), replacedBy: next.id },
  });
  if (claimed.count === 0) {
    await prisma.refreshToken.delete({ where: { id: next.id } });
    return { kind: "grace", userId: row.userId };
  }
  return { kind: "rotated", userId: row.userId, token: next.token, expiresAt: next.expiresAt };
}

export async function revokeRefreshFamily(prisma: PrismaClient, presented: string): Promise<void> {
  const row = await prisma.refreshToken.findUnique({ where: { tokenHash: hash(presented) } });
  if (!row) return;
  await prisma.refreshToken.updateMany({
    where: { familyId: row.familyId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
}
