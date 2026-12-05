import type { Redis } from "ioredis";
import type { PrismaClient } from "@pulse/db";

/**
 * Tiny read-through cache helper. Public status pages are the only unauthenticated, potentially
 * viral endpoint, so they're cached in Redis (short TTL + explicit invalidation on changes).
 */
export const statusPageCacheKey = (slug: string) => `cache:status-page:${slug}`;
export const STATUS_PAGE_TTL_SECONDS = 30;

export async function cached<T>(redis: Redis, key: string, ttlSeconds: number, load: () => Promise<T>): Promise<{ value: T; hit: boolean }> {
  const hit = await redis.get(key);
  if (hit) return { value: JSON.parse(hit) as T, hit: true };
  const value = await load();
  await redis.set(key, JSON.stringify(value), "EX", ttlSeconds);
  return { value, hit: false };
}

/** Drop cached public pages that include any of these monitors. */
export async function invalidateStatusPagesFor(prisma: PrismaClient, redis: Redis, monitorIds: string[]) {
  if (monitorIds.length === 0) return;
  const pages = await prisma.statusPage.findMany({
    where: { monitors: { some: { monitorId: { in: monitorIds } } } },
    select: { slug: true },
  });
  if (pages.length) await redis.del(...pages.map((p) => statusPageCacheKey(p.slug)));
}
