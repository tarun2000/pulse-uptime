"use client";

import { Area, AreaChart, CartesianGrid, Line, ResponsiveContainer, Tooltip, XAxis, YAxis, type TooltipProps } from "recharts";
import { formatMs, formatUptime, type Range, type SeriesPoint } from "@pulse/shared";

const fmtTick = (range: Range) => (t: string) => {
  const d = new Date(t);
  return range === "24h"
    ? d.toLocaleTimeString("en", { hour: "2-digit", minute: "2-digit", hour12: false })
    : d.toLocaleDateString("en", { month: "short", day: "numeric" });
};

function ChartTooltip({ active, payload, range }: TooltipProps<number, string> & { range: Range }) {
  const p = payload?.[0]?.payload as SeriesPoint | undefined;
  if (!active || !p) return null;
  const d = new Date(p.t);
  return (
    <div className="rounded border border-line bg-raised px-2.5 py-2 text-xs shadow-[0_8px_24px_rgb(0_0_0/0.3)]">
      <div className="mb-1 text-muted">
        {range === "24h" ? d.toLocaleString("en", { hour: "2-digit", minute: "2-digit", hour12: false, month: "short", day: "numeric" }) : d.toLocaleString("en", { month: "short", day: "numeric", hour: "2-digit", hour12: false })}
      </div>
      <dl className="grid grid-cols-[auto_auto] gap-x-4 gap-y-0.5">
        <dt className="flex items-center gap-1.5 text-muted">
          <span className="h-0.5 w-2.5 bg-accent" />
          avg
        </dt>
        <dd className="num text-right">{formatMs(p.avg)}</dd>
        <dt className="flex items-center gap-1.5 text-muted">
          <span className="h-0.5 w-2.5 border-t border-dashed border-muted" />
          p95
        </dt>
        <dd className="num text-right">{formatMs(p.p95)}</dd>
        <dt className="text-muted">uptime</dt>
        <dd className={`num text-right ${p.uptime !== null && p.uptime < 100 ? "text-down" : ""}`}>{formatUptime(p.uptime)}</dd>
      </dl>
    </div>
  );
}

export function ResponseChart({ series, range }: { series: SeriesPoint[]; range: Range }) {
  return (
    <ResponsiveContainer width="100%" height={220}>
      <AreaChart data={series} margin={{ top: 8, right: 4, left: 0, bottom: 0 }}>
        <defs>
          <linearGradient id="rt-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="rgb(var(--accent))" stopOpacity={0.18} />
            <stop offset="100%" stopColor="rgb(var(--accent))" stopOpacity={0} />
          </linearGradient>
        </defs>
        <CartesianGrid vertical={false} strokeDasharray="0" />
        <XAxis dataKey="t" tickFormatter={fmtTick(range)} tickLine={false} axisLine={false} minTickGap={48} tickMargin={8} />
        <YAxis tickFormatter={(v: number) => `${v}ms`} tickLine={false} axisLine={false} width={52} tickMargin={4} />
        <Tooltip content={<ChartTooltip range={range} />} cursor={{ stroke: "rgb(var(--line-strong))", strokeWidth: 1 }} isAnimationActive={false} />
        <Line type="monotone" dataKey="p95" stroke="rgb(var(--muted))" strokeWidth={1} strokeDasharray="3 3" dot={false} connectNulls={false} animationDuration={400} />
        <Area type="monotone" dataKey="avg" stroke="rgb(var(--accent))" strokeWidth={1.5} fill="url(#rt-fill)" dot={false} connectNulls={false} animationDuration={400} />
      </AreaChart>
    </ResponsiveContainer>
  );
}
