"use client";

import Link from "next/link";
import { use } from "react";
import { MonitorForm } from "@/components/monitor-form";
import { ErrorState, PageHeader, Skeleton } from "@/components/ui/misc";
import { useMonitor } from "@/lib/queries";

export default function EditMonitorPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { data, error, refetch } = useMonitor(id);
  return (
    <>
      <Link href={`/monitors/${id}`} className="mb-3 inline-block text-xs text-muted hover:text-fg">
        {data?.name ?? "Monitor"}
      </Link>
      <PageHeader title="Edit monitor" />
      {error ? <ErrorState error={error} onRetry={() => void refetch()} /> : data ? <MonitorForm monitor={data} /> : <Skeleton className="h-96 max-w-xl" />}
    </>
  );
}
