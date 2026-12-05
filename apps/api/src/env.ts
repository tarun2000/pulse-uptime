import { z } from "zod";

const schema = z.object({
  NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
  PORT: z.coerce.number().default(4000),
  HOST: z.string().default("0.0.0.0"),
  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().min(1),
  JWT_SECRET: z.string().min(16, "JWT_SECRET must be at least 16 characters"),
  ACCESS_TOKEN_TTL: z.string().default("15m"),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().positive().default(7),
  COOKIE_SECURE: z
    .string()
    .default("false")
    .transform((v) => v === "true"),
  APP_URL: z.string().url().default("http://localhost:3000"),
  SSRF_ALLOWED_HOSTS: z
    .string()
    .default("")
    .transform((v) =>
      v
        .split(",")
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean),
    ),
  TELEGRAM_BOT_TOKEN: z.string().optional().default(""),
  RATE_LIMIT_MAX: z.coerce.number().int().positive().default(300),
  AUTH_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(20),
  LOG_LEVEL: z.string().default("info"),
  /** Behind a reverse proxy (Vercel rewrites, Railway's edge): take the client IP from X-Forwarded-For. */
  TRUST_PROXY: z
    .string()
    .default("false")
    .transform((v) => v === "true"),
  /** Public demo deployments: the seeded demo account can look around but not change anything. */
  DEMO_READ_ONLY: z
    .string()
    .default("false")
    .transform((v) => v === "true"),
  DEMO_EMAIL: z.string().default("demo@pulse.dev"),
  /** The demo account's flaky monitor URL; powers the live panel on the landing page. */
  FLAKY_URL: z.string().optional().default(""),
  /** Browser-reachable origin of the flaky server (its /_control endpoints). */
  FLAKY_PUBLIC_URL: z.string().optional().default(""),
  /** All-in-one mode: the API proxies /demo-target/* to the demo server running beside it. */
  FLAKY_PROXY_TARGET: z.string().optional().default(""),
});

export type Env = z.infer<typeof schema>;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const parsed = schema.safeParse(source);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  ${i.path.join(".")}: ${i.message}`).join("\n");
    throw new Error(`Invalid environment:\n${issues}`);
  }
  return parsed.data;
}
