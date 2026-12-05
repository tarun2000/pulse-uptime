"use client";

import { Activity, Plus, Search } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { formatMs, formatUptime, intervalLabel, type MonitorDTO } from "@pulse/shared";
import { Heartbeat } from "@/components/heartbeat";
import { MonitorMenu } from "@/components/monitor-menu";
import { buttonClass } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { EmptyState, ErrorState, Kbd, PageHeader, Segmented, Skeleton, StatusDot } from "@/components/ui/misc";
import { useNow } from "@/hooks/use-now";
import { useMonitors, useOverview } from "@/lib/queries";
import { cn, hostOf, timeAgo } from "@/lib/utils";

type Filter = "all" | "UP" | "DOWN" | "PAUSED";

function OverviewStrip() {
  const { data, isLoading } = useOverview();
  const cells: Array<{ label: string; value: React.ReactNode; tone?: string }> = data
    ? [
        { label: "Monitors", value: data.total },
        { label: "Up", value: data.up, tone: data.up ? "text-up" : undefined },
        { label: "Down", value: data.down, tone: data.down ? "text-down" : undefined },
        { label: "Uptime, 24h", value: formatUptime(data.uptime24h), tone: data.uptime24h !== null && data.uptime24h < 99 ? "text-warn" : undefined },
        { label: "Avg response, 24h", value: formatMs(data.avgResponseMs24h) },
        { label: "Open incidents", value: data.openIncidents, tone: data.openIncidents ? "text-down" : undefined },
      ]
    : [];
  return (
    <div className="mb-6 grid grid-cols-2 gap-px overflow-hidden rounded-md border border-line bg-line sm:grid-cols-3 lg:grid-cols-6">
      {(isLoading || !data ? Array.from({ length: 6 }, () => null) : cells).map((c, i) => (
        <div key={i} className="bg-raised px-4 py-3">
          {c ? (
            <>
              <div className="text-xs text-muted">{c.label}</div>
              <div className={cn("num mt-1 text-lg font-medium", c.tone)}>{c.value}</div>
            </>
          ) : (
            <>
              <Skeleton className="h-3 w-16" />
              <Skeleton className="mt-2.5 h-5 w-10" />
            </>
          )}
        </div>
      ))}
    </div>
  );
}

function MonitorRow({ m, now }: { m: MonitorDTO; now: number }) {
  const router = useRouter();
  const failing = m.status !== "DOWN" && m.consecutiveFailures > 0 && !m.isPaused;
  return (
    <tr
      onClick={() => router.push(`/monitors/${m.id}`)}
      className={cn("group cursor-pointer border-b border-line last:border-b-0 hover:bg-sunken/60", m.isPaused && "text-muted")}
    >
      <td className="py-2.5 pl-4 pr-3">
        <div className="flex items-center gap-3">
          <StatusDot status={m.status} />
          <div className="min-w-0">
            <Link href={`/monitors/${m.id}`} className="block truncate font-medium text-fg" onClick={(e) => e.stopPropagation()}>
              {m.name}
            </Link>
            <div className="truncate font-mono text-xs text-faint">
              {m.method !== "GET" && <span className="mr-1.5 text-muted">{m.method}</span>}
              {hostOf(m.url)}
            </div>
          </div>
        </div>
      </td>
      <td className="hidden px-3 py-2.5 lg:table-cell">
        <Heartbeat values={m.sparkline} animateLast />
      </td>
      <td className="num hidden px-3 py-2.5 text-right sm:table-cell">
        <span className={cn(m.uptime24h !== null && m.uptime24h < 99 && "text-warn", m.uptime24h !== null && m.uptime24h < 95 && "text-down")}>{formatUptime(m.uptime24h)}</span>
      </td>
      <td className="num px-3 py-2.5 text-right">
        {m.status === "DOWN" || failing ? (
          <span className={cn("text-xs", m.status === "DOWN" ? "text-down" : "text-warn")} title={m.lastError ?? undefined}>
            {m.lastStatusCode ?? "ERR"}
          </span>
        ) : (
          formatMs(m.lastResponseTimeMs)
        )}
      </td>
      <td className="num hidden px-3 py-2.5 text-right text-xs text-muted md:table-cell">
        {m.isPaused ? "paused" : timeAgo(m.lastCheckedAt, now)}
        <span className="ml-1.5 text-faint">/ {intervalLabel(m.intervalSeconds)}</span>
      </td>
      <td className="py-2.5 pl-1 pr-3 text-right" onClick={(e) => e.stopPropagation()}>
        <MonitorMenu monitor={m} />
      </td>
    </tr>
  );
}

export default function MonitorsPage() {
  const { data, isLoading, error, refetch } = useMonitors();
  const now = useNow(5_000);
  const [filter, setFilter] = useState<Filter>("all");
  const [q, setQ] = useState("");

  const rows = useMemo(() => {
    const term = q.trim().toLowerCase();
    return (data ?? [])
      .filter((m) => filter === "all" || m.status === filter)
      .filter((m) => !term || m.name.toLowerCase().includes(term) || m.url.toLowerCase().includes(term))
      .sort((a, b) => Number(b.status === "DOWN") - Number(a.status === "DOWN"));
  }, [data, filter, q]);

  return (
    <>
      <PageHeader
        title="Monitors"
        description="Every endpoint you watch, checked from this server."
        actions={
          <Link href="/monitors/new" className={buttonClass({ variant: "primary" })}>
            <Plus /> New monitor <Kbd className="ml-1 border-accent-fg/20 bg-transparent text-accent-fg/70">N</Kbd>
          </Link>
        }
      />
      <OverviewStrip />

      {error ? (
        <ErrorState error={error} onRetry={() => void refetch()} />
      ) : !isLoading && data?.length === 0 ? (
        <EmptyState
          icon={<Activity />}
          title="No monitors yet"
          action={
            <Link href="/monitors/new" className={buttonClass({ variant: "primary" })}>
              <Plus /> Add your first monitor
            </Link>
          }
        >
          Add a URL and Pulse checks it every 30 seconds to 5 minutes. You&apos;ll get an email the moment it fails twice in a row.
        </EmptyState>
      ) : (
        <>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <Segmented
              label="Filter by status"
              value={filter}
              onChange={setFilter}
              options={[
                { value: "all", label: `All ${data?.length ?? ""}`.trim() },
                { value: "UP", label: "Up" },
                { value: "DOWN", label: "Down" },
                { value: "PAUSED", label: "Paused" },
              ]}
            />
            <div className="relative w-full sm:w-64">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-faint" />
              <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter by name or URL" className="pl-8" aria-label="Filter monitors" />
            </div>
          </div>
          <div className="overflow-hidden rounded-md border border-line bg-raised">
            <table className="w-full table-fixed text-sm">
              <colgroup>
                <col />
                <col className="hidden w-[168px] lg:table-column" />
                <col className="hidden w-[96px] sm:table-column" />
                <col className="w-[80px]" />
                <col className="hidden w-[136px] md:table-column" />
                <col className="w-[44px]" />
              </colgroup>
              <thead>
                <tr className="border-b border-line text-left text-xs text-muted">
                  <th className="py-2 pl-4 pr-3 font-normal">Monitor</th>
                  <th className="hidden px-3 py-2 font-normal lg:table-cell">Last 30 checks</th>
                  <th className="hidden px-3 py-2 text-right font-normal sm:table-cell">Uptime 24h</th>
                  <th className="px-3 py-2 text-right font-normal">Latency</th>
                  <th className="hidden px-3 py-2 text-right font-normal md:table-cell">Checked</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {isLoading
                  ? Array.from({ length: 6 }, (_, i) => (
                      <tr key={i} className="border-b border-line last:border-b-0">
                        <td className="py-3 pl-4 pr-3">
                          <div className="flex items-center gap-3">
                            <Skeleton className="size-2 rounded-full" />
                            <div className="space-y-1.5">
                              <Skeleton className="h-3 w-32" />
                              <Skeleton className="h-2.5 w-44" />
                            </div>
                          </div>
                        </td>
                        <td className="hidden px-3 lg:table-cell">
                          <Skeleton className="h-5 w-full" />
                        </td>
                        <td className="hidden px-3 sm:table-cell">
                          <Skeleton className="ml-auto h-3 w-12" />
                        </td>
                        <td className="px-3">
                          <Skeleton className="ml-auto h-3 w-10" />
                        </td>
                        <td className="hidden px-3 md:table-cell">
                          <Skeleton className="ml-auto h-3 w-16" />
                        </td>
                        <td />
                      </tr>
                    ))
                  : rows.map((m) => <MonitorRow key={m.id} m={m} now={now} />)}
              </tbody>
            </table>
            {!isLoading && rows.length === 0 && <p className="px-4 py-8 text-center text-sm text-muted">No monitors match this filter.</p>}
          </div>
        </>
      )}
    </>
  );
}
