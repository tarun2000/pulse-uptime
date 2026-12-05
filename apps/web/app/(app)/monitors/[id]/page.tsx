"use client";

import { useInfiniteQuery } from "@tanstack/react-query";
import { ArrowUpRight, MoreHorizontal, Pause, Play, RefreshCw } from "lucide-react";
import Link from "next/link";
import { use, useState } from "react";
import { formatDuration, formatMs, formatUptime, intervalLabel, type MonitorDTO, type Range } from "@pulse/shared";
import { MonitorMenu } from "@/components/monitor-menu";
import { ResponseChart } from "@/components/response-chart";
import { Button } from "@/components/ui/button";
import { EmptyState, ErrorState, Segmented, Skeleton, StatusDot, StatusText } from "@/components/ui/misc";
import { UptimeBars } from "@/components/uptime-bars";
import { useMonitorActions } from "@/hooks/use-monitor-actions";
import { useNow } from "@/hooks/use-now";
import { api } from "@/lib/api";
import { qk, useDailyBars, useMonitor, useMonitorIncidents, useMonitorStats, type ChecksPage } from "@/lib/queries";
import { cn, formatDateTime, timeAgo } from "@/lib/utils";

function Panel({ title, actions, children, className }: { title: string; actions?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <section className={cn("rounded-md border border-line bg-raised", className)}>
      <header className="flex min-h-11 flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-2">
        <h2 className="text-sm font-medium">{title}</h2>
        {actions}
      </header>
      {children}
    </section>
  );
}

function sslSummary(m: MonitorDTO, now: number) {
  if (!m.url.startsWith("https:")) return { value: "n/a", tone: "text-muted", hint: "HTTP only" };
  if (!m.sslExpiresAt) return { value: "—", tone: "", hint: "Checked on the next run" };
  const days = Math.floor((new Date(m.sslExpiresAt).getTime() - now) / 86_400_000);
  return {
    value: days < 0 ? "Expired" : `${days} days`,
    tone: days <= 14 ? "text-warn" : days < 0 ? "text-down" : "",
    hint: m.sslIssuer ?? undefined,
  };
}

function StatsStrip({ m, range }: { m: MonitorDTO; range: Range }) {
  const now = useNow(5_000);
  const { data: stats } = useMonitorStats(m.id, range);
  const ssl = sslSummary(m, now);
  const cells = [
    { label: `Uptime, ${range}`, value: formatUptime(stats?.uptime), tone: stats?.uptime != null && stats.uptime < 99 ? "text-warn" : "" },
    { label: `Avg response, ${range}`, value: formatMs(stats?.avgResponseMs) },
    { label: `p95, ${range}`, value: formatMs(stats?.p95ResponseMs) },
    { label: "Last check", value: m.isPaused ? "paused" : timeAgo(m.lastCheckedAt, now), hint: m.lastResponseTimeMs != null ? formatMs(m.lastResponseTimeMs) : undefined },
    { label: "TLS certificate", value: ssl.value, tone: ssl.tone, hint: ssl.hint },
  ];
  return (
    <div className="grid grid-cols-2 gap-px overflow-hidden rounded-md border border-line bg-line sm:grid-cols-3 lg:grid-cols-5">
      {cells.map((c) => (
        <div key={c.label} className="bg-raised px-4 py-3">
          <div className="text-xs text-muted">{c.label}</div>
          {stats || !c.label.includes(range) ? (
            <div className={cn("num mt-1 text-lg font-medium", c.tone)}>{c.value}</div>
          ) : (
            <Skeleton className="mt-2.5 h-5 w-16" />
          )}
          {c.hint && <div className="mt-0.5 truncate text-2xs text-faint">{c.hint}</div>}
        </div>
      ))}
    </div>
  );
}

function ChecksTable({ id }: { id: string }) {
  const [filter, setFilter] = useState<"all" | "failed">("all");
  const q = useInfiniteQuery({
    queryKey: qk.checks(id, filter),
    queryFn: ({ pageParam }) => api<ChecksPage>(`/monitors/${id}/checks?limit=15&status=${filter}${pageParam ? `&cursor=${encodeURIComponent(pageParam)}` : ""}`),
    initialPageParam: "",
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    // Live updates invalidate this query; only refetch the first page to keep it cheap.
    maxPages: 10,
  });
  const items = q.data?.pages.flatMap((p) => p.items) ?? [];
  return (
    <Panel
      title="Recent checks"
      actions={
        <Segmented label="Filter checks" value={filter} onChange={setFilter} options={[{ value: "all", label: "All" }, { value: "failed", label: "Failed" }]} />
      }
    >
      {q.isLoading ? (
        <div className="space-y-2 p-4">
          {Array.from({ length: 6 }, (_, i) => (
            <Skeleton key={i} className="h-4 w-full" />
          ))}
        </div>
      ) : items.length === 0 ? (
        <p className="px-4 py-8 text-center text-sm text-muted">{filter === "failed" ? "No failed checks in the last 7 days." : "No checks yet. The first one runs within a few seconds."}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-line text-left text-xs text-muted">
                <th className="py-2 pl-4 pr-2 font-normal">Time</th>
                <th className="px-2 py-2 font-normal">Result</th>
                <th className="px-2 py-2 text-right font-normal">Code</th>
                <th className="py-2 pl-2 pr-4 text-right font-normal">Latency</th>
              </tr>
            </thead>
            <tbody>
              {items.map((c) => (
                <tr key={c.id} className="border-b border-line last:border-b-0">
                  <td className="num whitespace-nowrap py-2 pl-4 pr-2 text-xs text-muted">{formatDateTime(c.checkedAt)}</td>
                  <td className="max-w-[220px] px-2 py-2">
                    {c.ok ? (
                      <span className="inline-flex items-center gap-1.5 text-xs">
                        <span className="size-1.5 rounded-full bg-up" /> OK
                      </span>
                    ) : (
                      <span className="flex items-center gap-1.5 text-xs text-down" title={c.error ?? undefined}>
                        <span className="size-1.5 shrink-0 rounded-full bg-down" />
                        <span className="truncate">{c.error}</span>
                      </span>
                    )}
                  </td>
                  <td className="num px-2 py-2 text-right text-xs">{c.statusCode ?? "—"}</td>
                  <td className="num py-2 pl-2 pr-4 text-right text-xs">{formatMs(c.responseTimeMs)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {q.hasNextPage && (
        <div className="border-t border-line p-2">
          <Button variant="ghost" size="sm" className="w-full" onClick={() => void q.fetchNextPage()} loading={q.isFetchingNextPage}>
            Load older checks
          </Button>
        </div>
      )}
    </Panel>
  );
}

function IncidentList({ id }: { id: string }) {
  const now = useNow(1_000);
  const { data, isLoading } = useMonitorIncidents(id);
  return (
    <Panel title="Incidents">
      {isLoading ? (
        <div className="space-y-3 p-4">
          {Array.from({ length: 3 }, (_, i) => (
            <Skeleton key={i} className="h-9 w-full" />
          ))}
        </div>
      ) : !data?.items.length ? (
        <p className="px-4 py-8 text-center text-sm text-muted">No incidents. An incident opens after 2 failed checks in a row.</p>
      ) : (
        <ol>
          {data.items.map((i) => {
            const open = !i.resolvedAt;
            const dur = open ? (now - new Date(i.startedAt).getTime()) / 1000 : (i.durationSeconds ?? 0);
            return (
              <li key={i.id} className="flex gap-3 border-b border-line px-4 py-3 last:border-b-0">
                <span className={cn("mt-1.5 size-1.5 shrink-0 rounded-full", open ? "bg-down" : "bg-faint")} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className={cn("truncate text-sm", open && "font-medium text-down")}>{i.cause}</span>
                    <span className={cn("num shrink-0 text-xs", open ? "text-down" : "text-muted")}>{formatDuration(dur)}</span>
                  </div>
                  <div className="num mt-0.5 text-xs text-faint">
                    {formatDateTime(i.startedAt)}
                    {open ? ", still open" : ` → ${formatDateTime(i.resolvedAt!)}`}
                  </div>
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </Panel>
  );
}

export default function MonitorDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const [range, setRange] = useState<Range>("24h");
  const { data: m, error, isLoading, refetch } = useMonitor(id);
  const { data: stats, isLoading: statsLoading } = useMonitorStats(id, range);
  const { data: bars } = useDailyBars(id);
  const { pause, resume, checkNow } = useMonitorActions();

  if (error) {
    return (
      <EmptyState title="Monitor not found" action={<Link href="/monitors" className="text-sm underline underline-offset-2">Back to monitors</Link>}>
        It may have been deleted, or it belongs to another account.
      </EmptyState>
    );
  }

  return (
    <div className="space-y-5">
      <Link href="/monitors" className="inline-block text-xs text-muted hover:text-fg">
        Monitors
      </Link>

      {isLoading || !m ? (
        <div className="space-y-2">
          <Skeleton className="h-6 w-56" />
          <Skeleton className="h-4 w-80" />
        </div>
      ) : (
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 space-y-1">
            <div className="flex items-center gap-2.5">
              <StatusDot status={m.status} />
              <h1 className="truncate text-lg font-semibold tracking-[-0.01em]">{m.name}</h1>
            </div>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
              <StatusText status={m.status} />
              {m.status === "DOWN" && m.lastError && <span className="text-down">{m.lastError}</span>}
              {m.status !== "DOWN" && m.consecutiveFailures > 0 && !m.isPaused && (
                <span className="text-warn">1 failed check, confirming…</span>
              )}
              <a href={m.url} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-0.5 font-mono text-muted hover:text-fg">
                {m.method} {m.url}
                <ArrowUpRight className="size-3" />
              </a>
              <span className="text-faint">every {intervalLabel(m.intervalSeconds)}</span>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {!m.isPaused && (
              <Button size="sm" onClick={() => checkNow.mutate(m)} loading={checkNow.isPending}>
                <RefreshCw /> Check now
              </Button>
            )}
            {m.isPaused ? (
              <Button size="sm" variant="primary" onClick={() => resume.mutate(m)}>
                <Play /> Resume
              </Button>
            ) : (
              <Button size="sm" onClick={() => pause.mutate(m)}>
                <Pause /> Pause
              </Button>
            )}
            <MonitorMenu
              monitor={m}
              trigger={
                <Button size="icon" aria-label="More actions">
                  <MoreHorizontal />
                </Button>
              }
            />
          </div>
        </div>
      )}

      {m && <StatsStrip m={m} range={range} />}

      <Panel
        title="Response time"
        actions={
          <Segmented
            label="Time range"
            value={range}
            onChange={setRange}
            options={[
              { value: "24h", label: "24h" },
              { value: "7d", label: "7d" },
              { value: "30d", label: "30d" },
            ]}
          />
        }
      >
        <div className="px-2 pb-2 pt-3">
          {statsLoading && !stats ? (
            <Skeleton className="mx-2 h-[220px]" />
          ) : stats && stats.series.length > 0 ? (
            <div className={cn("transition-opacity", statsLoading && "opacity-60")}>
              <ResponseChart series={stats.series} range={range} />
            </div>
          ) : (
            <p className="flex h-[220px] items-center justify-center text-sm text-muted">No data for this range yet.</p>
          )}
        </div>
      </Panel>

      <Panel title="Uptime, last 90 days" actions={bars && <span className="text-xs text-muted">Each bar is one UTC day</span>}>
        <div className="px-4 pb-3 pt-4">{bars ? <UptimeBars bars={bars} /> : <Skeleton className="h-8 w-full" />}</div>
      </Panel>

      <div className="grid gap-5 lg:grid-cols-[1.4fr_1fr]">
        <ChecksTable id={id} />
        <IncidentList id={id} />
      </div>
      {!m && !isLoading && <ErrorState error={new Error("Not found")} onRetry={() => void refetch()} />}
    </div>
  );
}
