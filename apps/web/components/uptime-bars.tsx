"use client";

import { useState } from "react";
import { formatDuration, formatUptime, type DailyBar } from "@pulse/shared";
import { cn, formatDate } from "@/lib/utils";

function barColor(b: DailyBar) {
  if (b.uptime === null) return "bg-line";
  // Colour by incidents, not raw failed checks: a single blip absorbed by the 2-strike rule
  // was never an outage, so that day stays green.
  if (b.uptime < 95) return "bg-down";
  if (b.incidents === 0 && b.downtimeSeconds === 0) return "bg-up";
  if (b.downtimeSeconds < 3600) return "bg-warn";
  return "bg-down";
}

/** 90-day uptime bars (status-page style). One shared tooltip instead of 90 Radix tooltips. */
export function UptimeBars({ bars, className }: { bars: DailyBar[]; className?: string }) {
  const [hover, setHover] = useState<number | null>(null);
  const active = hover !== null ? bars[hover] : null;

  return (
    <div className={cn("relative", className)} onMouseLeave={() => setHover(null)}>
      <div className="flex h-8 items-stretch gap-[2px]" role="img" aria-label={`Daily uptime for the last ${bars.length} days`}>
        {bars.map((b, i) => (
          <button
            key={b.date}
            type="button"
            tabIndex={-1}
            onMouseEnter={() => setHover(i)}
            onFocus={() => setHover(i)}
            onClick={() => setHover(i)}
            className={cn("min-w-0 flex-1 rounded-[2px] transition-opacity", barColor(b), hover !== null && hover !== i && "opacity-50")}
            aria-label={`${b.date}: ${formatUptime(b.uptime)}`}
          />
        ))}
      </div>
      <div className="mt-1.5 flex justify-between text-2xs text-faint">
        <span>{bars.length} days ago</span>
        <span>Today</span>
      </div>
      {active && hover !== null && (
        <div
          className="pointer-events-none absolute bottom-full z-20 mb-2 w-52 rounded border border-line bg-raised p-2.5 text-xs shadow-[0_8px_24px_rgb(0_0_0/0.3)]"
          style={{ left: `clamp(0px, calc(${((hover + 0.5) / bars.length) * 100}% - 104px), calc(100% - 208px))` }}
        >
          <div className="font-medium">{formatDate(active.date + "T00:00:00Z")}</div>
          {active.uptime === null ? (
            <div className="mt-1 text-muted">No data recorded</div>
          ) : (
            <dl className="mt-1.5 grid grid-cols-[1fr_auto] gap-y-0.5 text-muted">
              <dt>Uptime</dt>
              <dd className="num text-right text-fg">{formatUptime(active.uptime, 3)}</dd>
              <dt>Incidents</dt>
              <dd className="num text-right text-fg">{active.incidents}</dd>
              {active.downtimeSeconds > 0 && (
                <>
                  <dt>Downtime</dt>
                  <dd className="num text-right text-fg">{formatDuration(active.downtimeSeconds)}</dd>
                </>
              )}
            </dl>
          )}
        </div>
      )}
    </div>
  );
}
