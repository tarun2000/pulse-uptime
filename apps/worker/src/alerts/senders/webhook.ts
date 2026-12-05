import { createHmac } from "node:crypto";
import { Agent, request } from "undici";
import { validateMonitorUrl } from "@pulse/shared";
import type { Env } from "../../env";
import { guardedLookup } from "../../check/guarded-lookup";
import type { Sender } from "./types";

/**
 * Generic webhook: POST JSON, signed with HMAC-SHA256 so receivers can verify it came from us.
 * X-Pulse-Delivery is stable across retries, so receivers can de-duplicate on their side.
 * Uses the same SSRF-guarded DNS lookup as the checker (webhook URLs are user input too).
 */
export function createWebhookSender(env: Env): Sender {
  return async ({ channel, payload, idempotencyKey }) => {
    const url = channel.config.url ?? "";
    const problem = validateMonitorUrl(url, env.SSRF_ALLOWED_HOSTS);
    if (problem) throw new Error(`Webhook URL rejected: ${problem}`);

    const body = JSON.stringify({ type: payload.event, ...payload });
    const signature = createHmac("sha256", env.WEBHOOK_SIGNING_SECRET).update(body).digest("hex");
    const agent = new Agent({ connect: { lookup: guardedLookup(env.SSRF_ALLOWED_HOSTS), timeout: 10_000 } });
    try {
      const res = await request(url, {
        method: "POST",
        dispatcher: agent,
        headers: {
          "content-type": "application/json",
          "user-agent": "PulseWebhooks/1.0",
          "x-pulse-event": payload.event,
          "x-pulse-delivery": idempotencyKey,
          "x-pulse-signature": `sha256=${signature}`,
        },
        body,
        headersTimeout: 10_000,
        bodyTimeout: 10_000,
      });
      await res.body.dump();
      if (res.statusCode < 200 || res.statusCode >= 300) throw new Error(`Webhook responded ${res.statusCode}`);
    } finally {
      agent.destroy().catch(() => undefined);
    }
  };
}
