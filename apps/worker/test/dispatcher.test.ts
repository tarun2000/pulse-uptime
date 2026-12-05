import { describe, expect, it, vi } from "vitest";
import type { AlertChannelType, AlertPayload } from "@pulse/shared";
import { deliver, MAX_ALERT_ATTEMPTS, type ClaimedDelivery, type DeliveryStore } from "../src/alerts/dispatcher";
import type { Sender } from "../src/alerts/senders/types";

/** In-memory store with the same compare-and-swap semantics as the Prisma implementation. */
function memoryStore(channelEnabled = true) {
  type Row = { status: "PENDING" | "SENDING" | "SENT" | "FAILED"; lockedUntil: number; attempts: number };
  const rows = new Map<string, Row>();
  const payload: AlertPayload = {
    event: "MONITOR_DOWN",
    monitor: { id: "m1", name: "API", url: "https://api.example.com" },
    appUrl: "http://localhost:3000",
    occurredAt: new Date().toISOString(),
  };
  const store: DeliveryStore & { rows: typeof rows; add: (id: string) => void } = {
    rows,
    add: (id) => rows.set(id, { status: "PENDING", lockedUntil: 0, attempts: 0 }),
    async claim(id, leaseMs) {
      await Promise.resolve(); // force interleaving like a real DB round-trip
      const r = rows.get(id);
      if (!r || r.attempts >= MAX_ALERT_ATTEMPTS) return null;
      const claimable = r.status === "PENDING" || r.status === "FAILED" || (r.status === "SENDING" && r.lockedUntil < Date.now());
      if (!claimable) return null;
      r.status = "SENDING";
      r.lockedUntil = Date.now() + leaseMs;
      r.attempts++;
      const d: ClaimedDelivery = { id, dedupeKey: `key-${id}`, payload, channel: { id: "c1", type: "EMAIL", config: { email: "a@b.dev" }, enabled: channelEnabled } };
      return d;
    },
    async markSent(id) {
      rows.get(id)!.status = "SENT";
    },
    async markFailed(id) {
      const r = rows.get(id)!;
      r.status = "FAILED";
      r.lockedUntil = 0;
    },
  };
  return store;
}

const sendersWith = (email: Sender) =>
  ({ EMAIL: email, TELEGRAM: vi.fn(), WEBHOOK: vi.fn() }) as unknown as Record<AlertChannelType, Sender>;

describe("alert delivery idempotency", () => {
  it("sends exactly once when the same job is processed twice", async () => {
    const store = memoryStore();
    store.add("d1");
    const send = vi.fn(async () => undefined);
    expect(await deliver(store, sendersWith(send), "d1")).toBe("sent");
    expect(await deliver(store, sendersWith(send), "d1")).toBe("skipped");
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("sends exactly once when many workers race on the same delivery", async () => {
    const store = memoryStore();
    store.add("d1");
    const send = vi.fn(async () => new Promise<void>((r) => setTimeout(r, 10)));
    const results = await Promise.all(Array.from({ length: 10 }, () => deliver(store, sendersWith(send), "d1")));
    expect(send).toHaveBeenCalledTimes(1);
    expect(results.filter((r) => r === "sent")).toHaveLength(1);
  });

  it("passes a stable idempotency key to the provider on every retry", async () => {
    const store = memoryStore();
    store.add("d1");
    const keys: string[] = [];
    let calls = 0;
    const flaky: Sender = async ({ idempotencyKey }) => {
      keys.push(idempotencyKey);
      if (++calls < 3) throw new Error("provider 503");
    };
    await expect(deliver(store, sendersWith(flaky), "d1")).rejects.toThrow("provider 503");
    expect(store.rows.get("d1")!.status).toBe("FAILED");
    await expect(deliver(store, sendersWith(flaky), "d1")).rejects.toThrow();
    expect(await deliver(store, sendersWith(flaky), "d1")).toBe("sent");
    expect(new Set(keys)).toEqual(new Set(["key-d1"]));
  });

  it("gives up after the maximum number of attempts", async () => {
    const store = memoryStore();
    store.add("d1");
    const failing: Sender = async () => {
      throw new Error("down");
    };
    for (let i = 0; i < MAX_ALERT_ATTEMPTS; i++) await expect(deliver(store, sendersWith(failing), "d1")).rejects.toThrow();
    expect(await deliver(store, sendersWith(failing), "d1")).toBe("skipped");
  });

  it("re-claims a delivery whose worker crashed mid-send (expired lease)", async () => {
    const store = memoryStore();
    store.add("d1");
    store.rows.set("d1", { status: "SENDING", lockedUntil: Date.now() - 1, attempts: 1 });
    const send = vi.fn(async () => undefined);
    expect(await deliver(store, sendersWith(send), "d1")).toBe("sent");
  });

  it("does not send while another worker holds a valid lease", async () => {
    const store = memoryStore();
    store.add("d1");
    store.rows.set("d1", { status: "SENDING", lockedUntil: Date.now() + 60_000, attempts: 1 });
    const send = vi.fn(async () => undefined);
    expect(await deliver(store, sendersWith(send), "d1")).toBe("skipped");
    expect(send).not.toHaveBeenCalled();
  });

  it("skips disabled channels without retrying", async () => {
    const store = memoryStore(false);
    store.add("d1");
    const send = vi.fn(async () => undefined);
    expect(await deliver(store, sendersWith(send), "d1")).toBe("disabled");
    expect(send).not.toHaveBeenCalled();
    expect(store.rows.get("d1")!.status).toBe("SENT");
  });
});
