import type { Redis } from "ioredis";
import { REALTIME_CHANNEL, type RealtimeEvent } from "@pulse/shared";

export async function publishEvents(redis: Redis, events: RealtimeEvent[]) {
  if (events.length === 0) return;
  const pipe = redis.pipeline();
  for (const e of events) pipe.publish(REALTIME_CHANNEL, JSON.stringify(e));
  await pipe.exec();
}
