"use client";

import { useCallback, useEffect, useState } from "react";
import { formatDuration, type LiveDemoDTO } from "@pulse/shared";
import { Button } from "@/components/ui/button";
import { StatusDot } from "@/components/ui/misc";
import { useNow } from "@/hooks/use-now";
import { cn } from "@/lib/utils";

const POLL_MS = 3000;

type Phase = "healthy" | "confirming" | "down" | "recovered";
type Control = { mode: "auto" | "forced-up" | "forced-down"; forcedUntil: string | null };

const STEPS: Array<{ phase: Phase; label: string; detail: string }> = [
  { phase: "healthy", label: "Healthy", detail: "Checked every 30 seconds from the worker fleet." },
  { phase: "confirming", label: "Failed once", detail: "One failure could be a blip, so nobody is paged yet." },
  { phase: "down", label: "Confirmed down", detail: "Second failure in a row: incident opened, alert queued." },
  { phase: "recovered", label: "Recovered", detail: "First success closes the incident and sends the all-clear." },
];

const time = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });

function phaseOf(d: LiveDemoDTO, now: number): Phase {
  if (d.openIncident || d.monitor.status === "DOWN") return "down";
  if (d.monitor.consecutiveFailures >= 1) return "confirming";
  if (d.lastResolved && now - new Date(d.lastResolved.resolvedAt).getTime() < 3 * 60_000) return "recovered";
  return "healthy";
}

/**
 * The landing page's signature moment: the REAL demo monitor, polled every few seconds,
 * with a button that breaks the real flaky server. Visitors watch Pulse confirm the failure,
 * open an incident and recover, with no simulation involved.
 * Renders nothing when the deployment has no live demo configured.
 */
export function LiveDemo() {
  const [data, setData] = useState<LiveDemoDTO | null>(null);
  const [available, setAvailable] = useState(true);
  const [control, setControl] = useState<Control | null>(null);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const now = useNow(1000);

  const poll = useCallback(async () => {
    try {
      const res = await fetch("/api/public/live-demo", { cache: "no-store" });
      if (res.status === 404) return setAvailable(false);
      if (!res.ok) return;
      const body = (await res.json()) as LiveDemoDTO;
      setData(body);
      if (body.controlUrl) {
        const c = await fetch(body.controlUrl, { cache: "no-store" }).then((r) => (r.ok ? (r.json() as Promise<Control>) : null)).catch(() => null);
        setControl(c);
      }
    } catch {
      // Network blip: keep the last state and try again on the next tick.
    }
  }, []);

  useEffect(() => {
    void poll();
    const id = setInterval(() => void poll(), POLL_MS);
    return () => clearInterval(id);
  }, [poll]);

  async function send(action: "down" | "up" | "auto") {
    if (!data?.controlUrl) return;
    setBusy(true);
    setActionError(null);
    try {
      const res = await fetch(`${data.controlUrl}/${action}`, { method: "POST" });
      if (!res.ok) throw new Error();
      setControl((await res.json()) as Control);
    } catch {
      setActionError("Couldn't reach the demo server. Try again in a moment.");
    } finally {
      setBusy(false);
    }
  }

  if (!available) return null;

  const phase = data ? phaseOf(data, now) : "healthy";
  const phaseIndex = STEPS.findIndex((s) => s.phase === phase);
  const nextCheckIn = data?.monitor.lastCheckedAt
    ? Math.max(0, Math.ceil((new Date(data.monitor.lastCheckedAt).getTime() + data.monitor.intervalSeconds * 1000 - now) / 1000))
    : null;
  const checks = data ? [...data.checks].reverse() : [];
  const forcedDown = control?.mode === "forced-down";

  return (
    <div className="grid gap-px overflow-hidden rounded-lg border border-line bg-line lg:grid-cols-[1fr_360px]">
      {/* Live monitor */}
      <div className="bg-raised p-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <StatusDot status={phase === "down" ? "DOWN" : phase === "confirming" ? "PENDING" : "UP"} />
            <div>
              <div className="font-medium">{data?.monitor.name ?? "Flaky demo server"}</div>
              <div className="text-xs text-muted" aria-live="polite">
                {!data
                  ? "Connecting…"
                  : phase === "down"
                    ? `Down since ${time(data.openIncident?.startedAt ?? data.monitor.lastCheckedAt ?? new Date().toISOString())}`
                    : phase === "confirming"
                      ? "1 failure. Confirming on the next check…"
                      : phase === "recovered" && data.lastResolved
                        ? `Recovered after ${formatDuration(Math.round((new Date(data.lastResolved.resolvedAt).getTime() - new Date(data.lastResolved.startedAt).getTime()) / 1000))}`
                        : "Operational"}
              </div>
            </div>
          </div>
          <div className="num text-right text-xs text-muted">
            {nextCheckIn !== null && (
              <>
                next check in <span className="text-fg">{nextCheckIn}s</span>
              </>
            )}
          </div>
        </div>

        {/* Last 12 real check results */}
        <div className="mt-6">
          <div className="flex h-16 items-end gap-1" aria-label="Most recent checks, oldest first" role="img">
            {Array.from({ length: 12 }, (_, i) => {
              const c = checks[i - (12 - checks.length)];
              if (!c) return <span key={i} className="h-1.5 flex-1 rounded-sm bg-line" />;
              const h = c.ok ? 30 + Math.min(70, ((c.responseTimeMs ?? 0) / 250) * 70) : 100;
              return (
                <span
                  key={c.checkedAt}
                  title={`${time(c.checkedAt)}: ${c.ok ? `${c.responseTimeMs}ms` : (c.error ?? `HTTP ${c.statusCode}`)}`}
                  style={{ height: `${h}%` }}
                  className={cn("flex-1 rounded-sm", c.ok ? "bg-up/70" : "bg-down", i === 11 && "origin-bottom animate-tick-in")}
                />
              );
            })}
          </div>
          <div className="mt-2 flex justify-between text-2xs text-faint">
            <span>6 minutes ago</span>
            <span>now</span>
          </div>
        </div>

        <ol className="mt-5 space-y-1.5 border-t border-line pt-4 font-mono text-xs" aria-label="Latest check results">
          {data?.checks.slice(0, 4).map((c) => (
            <li key={c.checkedAt} className="flex gap-3 animate-fade-in">
              <span className="num shrink-0 text-faint">{time(c.checkedAt)}</span>
              {c.ok ? (
                <span className="text-muted">
                  <span className="text-up">{c.statusCode}</span> in {c.responseTimeMs}ms
                </span>
              ) : (
                <span className="truncate text-down">{c.error ?? `HTTP ${c.statusCode}`}</span>
              )}
            </li>
          ))}
        </ol>
      </div>

      {/* State machine + control */}
      <div className="flex flex-col bg-canvas p-5 sm:p-6">
        <ol className="space-y-4">
          {STEPS.map((s, i) => {
            const active = i === phaseIndex;
            const done = phase !== "healthy" && i < phaseIndex;
            return (
              <li key={s.phase} className="flex gap-3">
                <span
                  className={cn(
                    "mt-1 size-2.5 shrink-0 rounded-full border transition-colors duration-300",
                    active
                      ? s.phase === "down"
                        ? "border-down bg-down"
                        : s.phase === "confirming"
                          ? "border-warn bg-warn"
                          : "border-up bg-up"
                      : done
                        ? "border-line-strong bg-line-strong"
                        : "border-line-strong",
                  )}
                />
                <div className={cn("transition-opacity duration-300", !active && "opacity-55")}>
                  <div className="text-sm font-medium">{s.label}</div>
                  <div className="text-xs leading-5 text-muted">{s.detail}</div>
                </div>
              </li>
            );
          })}
        </ol>

        <div className="mt-auto pt-6">
          {data?.controlUrl ? (
            <>
              {forcedDown ? (
                <Button variant="secondary" size="lg" className="w-full" loading={busy} onClick={() => void send("up")}>
                  Bring the server back
                </Button>
              ) : (
                <Button variant="danger" size="lg" className="w-full" loading={busy} onClick={() => void send("down")}>
                  Break the demo server
                </Button>
              )}
              <p className="mt-2 text-xs leading-5 text-faint">
                {forcedDown
                  ? control?.forcedUntil
                    ? `It's returning 503s. It fixes itself at ${time(control.forcedUntil)} if nobody brings it back.`
                    : "It's returning 503s until someone brings it back."
                  : "Makes the real server return 503s. Pulse should call it down within a minute."}
              </p>
              {actionError && <p className="mt-2 text-xs text-down">{actionError}</p>}
            </>
          ) : (
            <p className="text-xs leading-5 text-faint">This server fails on its own every few minutes. Leave the page open and watch.</p>
          )}
        </div>
      </div>
    </div>
  );
}
