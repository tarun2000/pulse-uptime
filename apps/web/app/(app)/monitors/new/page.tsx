import Link from "next/link";
import { MonitorForm } from "@/components/monitor-form";
import { PageHeader } from "@/components/ui/misc";

export const metadata = { title: "New monitor" };

export default function NewMonitorPage() {
  return (
    <>
      <Link href="/monitors" className="mb-3 inline-block text-xs text-muted hover:text-fg">
        Monitors
      </Link>
      <PageHeader title="New monitor" description="Pulse requests this URL on a schedule and records status, latency and errors." />
      <MonitorForm />
    </>
  );
}
