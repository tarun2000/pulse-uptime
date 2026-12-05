import { FAILURE_THRESHOLD } from "./constants";

export type MonitorStatus = "PENDING" | "UP" | "DOWN" | "PAUSED";

export interface MonitorState {
  status: MonitorStatus;
  consecutiveFailures: number;
}

export type TransitionEvent = "WENT_DOWN" | "RECOVERED" | null;

export interface TransitionResult {
  next: MonitorState;
  event: TransitionEvent;
}

/**
 * Pure state machine for a monitor. Given the current state and the outcome of one check,
 * return the next state and (optionally) an event that should open/close an incident.
 *
 *  - A single failure never flips UP -> DOWN. We need `threshold` failures in a row.
 *    This filters out one-off network blips (the main source of false alerts).
 *  - A single success flips DOWN -> UP: recovery should be reported fast.
 *  - PENDING (never checked yet) becomes UP on first success without an event, and DOWN
 *    after `threshold` failures (which *does* open an incident).
 *  - PAUSED monitors ignore results (a check that was in flight when the user paused).
 */
export function transition(
  state: MonitorState,
  ok: boolean,
  threshold: number = FAILURE_THRESHOLD,
): TransitionResult {
  if (state.status === "PAUSED") return { next: state, event: null };

  if (ok) {
    const event: TransitionEvent = state.status === "DOWN" ? "RECOVERED" : null;
    return { next: { status: "UP", consecutiveFailures: 0 }, event };
  }

  const failures = state.consecutiveFailures + 1;
  if (state.status !== "DOWN" && failures >= threshold) {
    return { next: { status: "DOWN", consecutiveFailures: failures }, event: "WENT_DOWN" };
  }
  return { next: { status: state.status, consecutiveFailures: failures }, event: null };
}
