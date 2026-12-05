import type { AlertChannelType, AlertPayload } from "@pulse/shared";

export interface SendContext {
  channel: { id: string; type: AlertChannelType; config: Record<string, string> };
  payload: AlertPayload;
  /** Stable per (event, channel): forwarded to providers that support idempotency keys. */
  idempotencyKey: string;
}

export type Sender = (ctx: SendContext) => Promise<void>;
