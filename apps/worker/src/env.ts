import { z } from "zod";

const list = (v: string) =>
  v
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);

const schema = z.object({
  NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().min(1),
  APP_URL: z.string().url().default("http://localhost:3000"),
  RESEND_API_KEY: z.string().optional().default(""),
  EMAIL_FROM: z.string().default("Pulse Alerts <alerts@pulse.dev>"),
  SMTP_HOST: z.string().optional().default(""),
  SMTP_PORT: z.coerce.number().default(1025),
  TELEGRAM_BOT_TOKEN: z.string().optional().default(""),
  WEBHOOK_SIGNING_SECRET: z.string().default("dev-webhook-secret"),
  SSRF_ALLOWED_HOSTS: z.string().default("").transform(list),
  CHECK_CONCURRENCY: z.coerce.number().int().min(1).max(500).default(50),
  SCHEDULER_TICK_MS: z.coerce.number().int().min(200).default(1000),
  /** Which roles this process runs. Lets you scale checkers separately from the scheduler. */
  WORKER_ROLES: z.string().default("scheduler,checks,alerts,maintenance").transform(list),
  LOG_LEVEL: z.string().default("info"),
});

export type Env = z.infer<typeof schema>;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const parsed = schema.safeParse(source);
  if (!parsed.success) {
    throw new Error("Invalid environment:\n" + parsed.error.issues.map((i) => `  ${i.path.join(".")}: ${i.message}`).join("\n"));
  }
  return parsed.data;
}
