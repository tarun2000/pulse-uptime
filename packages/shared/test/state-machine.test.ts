import { describe, expect, it } from "vitest";
import { transition, type MonitorState } from "../src/state-machine";

const run = (start: MonitorState, outcomes: boolean[]) => {
  let state = start;
  const events: string[] = [];
  for (const ok of outcomes) {
    const r = transition(state, ok, 2);
    state = r.next;
    if (r.event) events.push(r.event);
  }
  return { state, events };
};

describe("monitor state machine", () => {
  const up: MonitorState = { status: "UP", consecutiveFailures: 0 };

  it("stays UP after a single failure (no false alert)", () => {
    const { state, events } = run(up, [false]);
    expect(state).toEqual({ status: "UP", consecutiveFailures: 1 });
    expect(events).toEqual([]);
  });

  it("goes DOWN after 2 consecutive failures and emits WENT_DOWN once", () => {
    const { state, events } = run(up, [false, false, false, false]);
    expect(state.status).toBe("DOWN");
    expect(state.consecutiveFailures).toBe(4);
    expect(events).toEqual(["WENT_DOWN"]);
  });

  it("recovers to UP after a single success and emits RECOVERED", () => {
    const { state, events } = run(up, [false, false, true]);
    expect(state).toEqual({ status: "UP", consecutiveFailures: 0 });
    expect(events).toEqual(["WENT_DOWN", "RECOVERED"]);
  });

  it("ignores flapping: alternating fail/success never alerts", () => {
    const { state, events } = run(up, [false, true, false, true, false, true, false]);
    expect(state.status).toBe("UP");
    expect(events).toEqual([]);
  });

  it("a success resets the failure counter", () => {
    const { state, events } = run(up, [false, true, false]);
    expect(state.consecutiveFailures).toBe(1);
    expect(events).toEqual([]);
  });

  it("PENDING becomes UP silently on first success", () => {
    const r = transition({ status: "PENDING", consecutiveFailures: 0 }, true);
    expect(r).toEqual({ next: { status: "UP", consecutiveFailures: 0 }, event: null });
  });

  it("PENDING goes DOWN (with an incident) after the threshold", () => {
    const { state, events } = run({ status: "PENDING", consecutiveFailures: 0 }, [false, false]);
    expect(state.status).toBe("DOWN");
    expect(events).toEqual(["WENT_DOWN"]);
  });

  it("PAUSED ignores results", () => {
    const paused: MonitorState = { status: "PAUSED", consecutiveFailures: 0 };
    expect(transition(paused, false)).toEqual({ next: paused, event: null });
    expect(transition(paused, true)).toEqual({ next: paused, event: null });
  });

  it("respects a custom threshold", () => {
    const { events } = run(up, [false, false]);
    expect(events).toEqual(["WENT_DOWN"]);
    let s = up;
    for (let i = 0; i < 2; i++) s = transition(s, false, 3).next;
    expect(s.status).toBe("UP");
    expect(transition(s, false, 3).event).toBe("WENT_DOWN");
  });
});
