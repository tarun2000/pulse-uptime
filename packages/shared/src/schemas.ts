import { z } from "zod";
import { CHECK_INTERVALS, DEFAULT_TIMEOUT_MS, MAX_TIMEOUT_MS, MIN_TIMEOUT_MS } from "./constants";
import { isValidStatusSpec } from "./status-codes";

export const emailSchema = z.string().trim().toLowerCase().email("Enter a valid email").max(254);

export const signupSchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(80),
  email: emailSchema,
  password: z.string().min(8, "Use at least 8 characters").max(128),
});
export type SignupInput = z.infer<typeof signupSchema>;

export const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1, "Password is required").max(128),
});
export type LoginInput = z.infer<typeof loginSchema>;

const intervalSchema = z.coerce
  .number()
  .int()
  .refine((v) => (CHECK_INTERVALS as readonly number[]).includes(v), "Interval must be 30s, 1m or 5m");

// Field rules with NO defaults: the update schema is built from these, so a PATCH that sends only
// { name } can never reset other fields (Zod 4 applies .default() even inside .partial()).
const monitorFields = {
  name: z.string().trim().min(1, "Name is required").max(80),
  url: z.string().trim().url("Enter a full URL, e.g. https://example.com").max(2048),
  method: z.enum(["GET", "HEAD"]),
  intervalSeconds: intervalSchema,
  timeoutMs: z.coerce.number().int().min(MIN_TIMEOUT_MS).max(MAX_TIMEOUT_MS),
  expectedStatus: z.string().trim().refine(isValidStatusSpec, 'Use codes or ranges like "200-299, 301"'),
  keyword: z
    .string()
    .trim()
    .max(200)
    .nullish()
    .transform((v) => (v ? v : null)),
};

const monitorBase = z.object({
  ...monitorFields,
  method: monitorFields.method.default("GET"),
  intervalSeconds: monitorFields.intervalSeconds.default(60),
  timeoutMs: monitorFields.timeoutMs.default(DEFAULT_TIMEOUT_MS),
  expectedStatus: monitorFields.expectedStatus.default("200-299"),
});

type RefinableMonitor = { keyword?: string | null; method?: string; timeoutMs?: number; intervalSeconds?: number };
const monitorRefinements = <T extends z.ZodType<RefinableMonitor>>(schema: T) =>
  schema
    .refine(
      (m) => !(m.keyword && m.method === "HEAD"),
      { message: "Keyword checks need GET (HEAD responses have no body)", path: ["keyword"] },
    )
    .refine(
      (m) =>
        m.timeoutMs === undefined || m.intervalSeconds === undefined || m.timeoutMs < m.intervalSeconds * 1000,
      { message: "Timeout must be shorter than the interval", path: ["timeoutMs"] },
    );

export const createMonitorSchema = monitorRefinements(monitorBase);
export type CreateMonitorInput = z.input<typeof monitorBase>;

const monitorUpdateBase = z.object(monitorFields).partial();
export const updateMonitorSchema = monitorRefinements(monitorUpdateBase);
export type UpdateMonitorInput = z.input<typeof monitorUpdateBase>;

export const alertChannelSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("EMAIL"),
    name: z.string().trim().min(1).max(80),
    config: z.object({ email: emailSchema }),
  }),
  z.object({
    type: z.literal("TELEGRAM"),
    name: z.string().trim().min(1).max(80),
    config: z.object({ chatId: z.string().trim().regex(/^-?\d+$/, "Telegram chat IDs are numeric") }),
  }),
  z.object({
    type: z.literal("WEBHOOK"),
    name: z.string().trim().min(1).max(80),
    config: z.object({ url: z.string().trim().url().max(2048) }),
  }),
]);
export type AlertChannelInput = z.infer<typeof alertChannelSchema>;

export const statusPageSchema = z.object({
  title: z.string().trim().min(1, "Title is required").max(80),
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .min(3, "At least 3 characters")
    .max(48)
    .regex(/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/, "Lowercase letters, numbers and dashes only"),
  description: z
    .string()
    .trim()
    .max(280)
    .nullish()
    .transform((v) => (v ? v : null)),
  monitorIds: z.array(z.string().min(1)).max(50).default([]),
});
export type StatusPageInput = z.input<typeof statusPageSchema>;

export const rangeSchema = z.enum(["24h", "7d", "30d"]);
export type Range = z.infer<typeof rangeSchema>;

export const paginationSchema = z.object({
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});
