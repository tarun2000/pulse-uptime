"use client";

import { useEffect, useRef, useState } from "react";
import { formatDuration } from "@pulse/shared";
import { cn } from "@/lib/utils";
import { Heartbeat } from "./heartbeat";
import { StatusDot } from "./ui/misc";

/**
 * A scripted, self-contained simulation of the dashboard: no network calls.
 * One monitor fails, gets confirmed on the second failure, alerts once, then recovers:
 * the exact behaviour of the real state machine.
 */
interface Sim {
  name: string;
  host: string;
  base: number;
  values: Array<number | null>;
  status: "UP" | "DOWN";
  failures: number;
}

const START: Array<Omit<Sim, "values" | "status" | "failures">> = [
  { name: "checkout-api", host: "api.acme.dev/v1/health", base: 118 },
  { name: "Marketing site", host: "acme.dev", base: 64 },
  { name: "Auth service", host: "auth.acme.dev/healthz", base: 92 },
  { name: "Webhooks ingest", host: "hooks.acme.dev/ping", base: 141 },
  { name: "Docs", host: "docs.acme.dev", base: 77 },
];

const FAIL_AT = 6; // tick on which checkout-api starts failing
const RECOVER_AT = 13;

function seeded(i: number) {
  const x = Math.sin(i * 12.9898) * 43758.5453;
  return x - Math.floor(x);
}

function initial(): Sim[] {
  return START.map((s, k) => ({
    ...s,
    status: "UP",
    failures: 0,
    values: Array.from({ length: 30 }, (_, i) => Math.round(s.base * (0.75 + seeded(i + k * 31) * 0.6))),
  }));
}

interface LogLine {
  t: string;
  text: string;
  tone: "down" | "up" | "warn" | "muted";
}

const clock = (offset: number) => {
  const d = new Date(Date.UTC(2026, 0, 1, 14, 2, 0) + offset * 30_000);
  return d.toISOString().slice(11, 19);
};

export function LandingDemo() {
  const [sims, setSims] = useState<Sim[]>(initial);
  const simsRef = useRef<Sim[]>(sims);
  const [log, setLog] = useState<LogLine[]>([{ t: clock(0), text: "5 monitors checking every 30s", tone: "muted" }]);
  const tick = useRef(0);
  const [reduced, setReduced] = useState(false);

  useEffect(() => {
    setReduced(window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  }, []);

  useEffect(() => {
    if (reduced) return;
    const id = setInterval(() => {
      tick.current = (tick.current + 1) % 20;
      const n = tick.current;
      const events: LogLine[] = [];
      const next = simsRef.current.map((s, k): Sim => {
          let v: number | null = Math.round(s.base * (0.75 + Math.random() * 0.6));
          let { status, failures } = s;
          if (k === 0) {
            if (n === 0) return { ...s, status: "UP", failures: 0, values: [...s.values, v].slice(-30) };
            const failing = n >= FAIL_AT && n < RECOVER_AT;
            if (failing) {
              v = null;
              failures += 1;
              if (failures === 1) events.push({ t: clock(n), text: "checkout-api failed once: HTTP 503. Confirming…", tone: "warn" });
              if (failures === 2 && status === "UP") {
                status = "DOWN";
                events.push({ t: clock(n), text: "checkout-api is down. Incident opened", tone: "down" });
                events.push({ t: clock(n), text: "Alert emailed to oncall@acme.dev (once)", tone: "muted" });
              }
            } else if (status === "DOWN") {
              status = "UP";
              events.push({ t: clock(n), text: `checkout-api recovered after ${formatDuration((n - FAIL_AT) * 30)}`, tone: "up" });
              failures = 0;
            } else failures = 0;
          }
          return { ...s, status, failures, values: [...s.values, v].slice(-30) };
      });
      simsRef.current = next;
      setSims(next);
      if (events.length) setLog((l) => [...events.reverse(), ...l].slice(0, 6));
    }, 1400);
    return () => clearInterval(id);
  }, [reduced]);

  const down = sims.filter((s) => s.status === "DOWN").length;

  return (
    <div className="overflow-hidden rounded-lg border border-line bg-raised shadow-[0_32px_80px_-24px_rgb(0_0_0/0.45)]">
      <div className="flex items-center justify-between border-b border-line px-4 py-2.5">
        <span className="text-xs font-medium">Monitors</span>
        <span className="flex items-center gap-3 text-xs text-muted">
          <span className="num">
            <span className="text-up">{sims.length - down} up</span>
            {down > 0 && <span className="ml-2 text-down">{down} down</span>}
          </span>
          <span className="flex items-center gap-1.5">
            <span className="size-1.5 rounded-full bg-up" /> Live
          </span>
        </span>
      </div>
      <div className="grid md:grid-cols-[1fr_300px]">
        <table className="w-full text-sm" aria-label="Simulated monitor dashboard">
          <tbody>
            {sims.map((s, k) => {
              const confirming = s.status === "UP" && s.failures === 1;
              const last = s.values[s.values.length - 1];
              return (
                <tr key={s.name} className={cn("border-b border-line last:border-b-0 transition-colors duration-500", s.status === "DOWN" && "bg-down/[0.05]")}>
                  <td className="py-2.5 pl-4 pr-3">
                    <div className="flex items-center gap-3">
                      <StatusDot status={s.status} />
                      <div className="min-w-0">
                        <div className="truncate font-medium">{s.name}</div>
                        <div className="truncate font-mono text-2xs text-faint">{s.host}</div>
                      </div>
                    </div>
                  </td>
                  <td className="hidden px-3 py-2.5 sm:table-cell">
                    <Heartbeat values={s.values} animateLast={k >= 0} />
                  </td>
                  <td className="num w-20 py-2.5 pl-3 pr-4 text-right text-xs">
                    {s.status === "DOWN" ? <span className="text-down">503</span> : confirming ? <span className="text-warn">503</span> : `${last ?? 0}ms`}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <div className="border-t border-line bg-sunken/50 md:border-l md:border-t-0">
          <div className="px-4 py-2.5 text-xs font-medium">Activity</div>
          <ol className="space-y-2 px-4 pb-4" aria-live="polite">
            {log.map((l, i) => (
              <li key={`${l.t}-${l.text}-${i}`} className={cn("flex gap-2.5 text-xs leading-5", i === 0 && "animate-[tick-in_300ms_ease-out]")}>
                <span className="num shrink-0 text-faint">{l.t}</span>
                <span className={cn(l.tone === "down" && "text-down", l.tone === "up" && "text-up", l.tone === "warn" && "text-warn", l.tone === "muted" && "text-muted")}>{l.text}</span>
              </li>
            ))}
          </ol>
        </div>
      </div>
    </div>
  );
}
