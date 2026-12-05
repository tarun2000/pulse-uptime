import type { Env } from "../../env";
import { renderAlert } from "../templates";
import type { Sender } from "./types";

/** Telegram Bot API. Note: Telegram has no idempotency key, so this channel is at-least-once. */
export function createTelegramSender(env: Env): Sender {
  return async ({ channel, payload }) => {
    if (!env.TELEGRAM_BOT_TOKEN) throw new Error("TELEGRAM_BOT_TOKEN is not configured");
    const msg = renderAlert(payload);
    const res = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ chat_id: channel.config.chatId, text: msg.text, disable_web_page_preview: true }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`Telegram responded ${res.status}: ${(await res.text()).slice(0, 200)}`);
  };
}
