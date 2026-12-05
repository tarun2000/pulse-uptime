import { PrismaClient } from "@prisma/client";

export * from "@prisma/client";
export { rollupHours, pruneCheckResults, floorToHour } from "./rollup";

const globalForPrisma = globalThis as unknown as { __pulsePrisma?: PrismaClient };

/**
 * One PrismaClient per process. In dev, hot reload would otherwise create a new
 * connection pool on every reload and exhaust Postgres connections.
 */
export function createPrismaClient(): PrismaClient {
  return new PrismaClient({
    log: process.env.PRISMA_LOG === "query" ? ["query", "warn", "error"] : ["warn", "error"],
  });
}

export const prisma: PrismaClient = globalForPrisma.__pulsePrisma ?? createPrismaClient();
if (process.env.NODE_ENV !== "production") globalForPrisma.__pulsePrisma = prisma;
