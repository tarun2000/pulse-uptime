"use client";

import { Siren } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { formatDuration } from "@pulse/shared";
import { EmptyState, ErrorState, PageHeader, Segmented, Skeleton } from "@/components/ui/misc";
import { useNow } from "@/hooks/use-now";
import { useIncidents } from "@/lib/queries";
import { cn, formatDateTime } from "@/lib/utils";

type Filter = "all" | "open" | "resolved";

export default function IncidentsPage() {
  const [filter, setFilter] = useState<Filter>("all");
  const { data, isLoading, error, refetch } = useIncidents(filter);
  const now = useNow(1_000);

  return (
    <>
      <PageHeader title="Incidents" description="An incident opens when a monitor fails 2 checks in a row and closes on the next success." />
      <div className="mb-3">
        <Segmented
          label="Filter incidents"
          value={filter}
          onChange={setFilter}
          options={[
            { value: "all", label: "All" },
            { value: "open", label: "Open" },
            { value: "resolved", label: "Resolved" },
          ]}
        />
      </div>
      {error ? (
        <ErrorState error={error} onRetry={() => void refetch()} />
      ) : isLoading ? (
        <div className="space-y-2">
          {Array.from({ length: 6 }, (_, i) => (
            <Skeleton key={i} className="h-12 w-full" />
          ))}
        </div>
      ) : !data?.items.length ? (
        <EmptyState icon={<Siren />} title={filter === "open" ? "Nothing is down" : "No incidents yet"}>
          {filter === "open" ? "Every active monitor passed its last check." : "When a monitor goes down, the outage is recorded here with its cause and duration."}
        </EmptyState>
      ) : (
        <div className="overflow-hidden rounded-md border border-line bg-raised">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-line text-left text-xs text-muted">
                <th className="py-2 pl-4 pr-3 font-normal">Monitor</th>
                <th className="hidden px-3 py-2 font-normal md:table-cell">Cause</th>
                <th className="hidden px-3 py-2 font-normal sm:table-cell">Started</th>
                <th className="py-2 pl-3 pr-4 text-right font-normal">Duration</th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((i) => {
                const open = !i.resolvedAt;
                const dur = open ? (now - new Date(i.startedAt).getTime()) / 1000 : (i.durationSeconds ?? 0);
                return (
                  <tr key={i.id} className="border-b border-line last:border-b-0 hover:bg-sunken/60">
                    <td className="py-2.5 pl-4 pr-3">
                      <Link href={`/monitors/${i.monitorId}`} className="flex items-center gap-2.5 font-medium">
                        <span className={cn("size-1.5 shrink-0 rounded-full", open ? "bg-down" : "bg-faint")} />
                        {i.monitorName}
                        {open && <span className="rounded-sm bg-down/15 px-1.5 text-2xs font-medium text-down">Open</span>}
                      </Link>
                      <div className="mt-0.5 truncate pl-4 text-xs text-muted md:hidden">{i.cause}</div>
                    </td>
                    <td className="hidden max-w-[320px] truncate px-3 py-2.5 text-muted md:table-cell">{i.cause}</td>
                    <td className="num hidden whitespace-nowrap px-3 py-2.5 text-xs text-muted sm:table-cell">{formatDateTime(i.startedAt)}</td>
                    <td className={cn("num py-2.5 pl-3 pr-4 text-right", open && "text-down")}>{formatDuration(dur)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
