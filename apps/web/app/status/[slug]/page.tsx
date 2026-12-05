import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { formatDuration, formatUptime, type PublicStatusPageDTO } from "@pulse/shared";
import { AutoRefresh } from "@/components/auto-refresh";
import { LogoMark } from "@/components/logo";
import { ThemeToggle } from "@/components/theme-toggle";
import { StatusDot } from "@/components/ui/misc";
import { UptimeBars } from "@/components/uptime-bars";
import { cn, formatDateTime } from "@/lib/utils";

export const dynamic = "force-dynamic";

const API = process.env.API_INTERNAL_URL ?? process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";

async function load(slug: string): Promise<PublicStatusPageDTO | null> {
  const res = await fetch(`${API}/public/status/${encodeURIComponent(slug)}`, { cache: "no-store" }).catch(() => null);
  if (!res) throw new Error("Status service unreachable");
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Status service returned ${res.status}`);
  return res.json();
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const page = await load(slug).catch(() => null);
  return { title: page ? page.title : "Status page", description: page?.description ?? undefined };
}

const OVERALL = {
  operational: { text: "All systems operational", tone: "text-up", ring: "border-up/30 bg-up/[0.06]", dot: "UP" as const },
  partial_outage: { text: "Some systems are down", tone: "text-warn", ring: "border-warn/30 bg-warn/[0.06]", dot: "DOWN" as const },
  major_outage: { text: "Major outage", tone: "text-down", ring: "border-down/30 bg-down/[0.06]", dot: "DOWN" as const },
  unknown: { text: "No monitors to report", tone: "text-muted", ring: "border-line", dot: "PAUSED" as const },
};

export default async function StatusPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const page = await load(slug);
  if (!page) notFound();
  const overall = OVERALL[page.overall];

  return (
    <div className="min-h-dvh">
      <AutoRefresh seconds={30} />
      <div className="mx-auto w-full max-w-[760px] px-4 pb-16 pt-10 sm:pt-16">
        <header className="mb-8 flex items-start justify-between gap-4">
          <div>
            <h1 className="text-xl font-semibold tracking-[-0.02em]">{page.title}</h1>
            {page.description && <p className="mt-1 max-w-prose text-sm text-muted">{page.description}</p>}
          </div>
          <ThemeToggle />
        </header>

        <div className={cn("flex items-center gap-3 rounded-md border px-4 py-4", overall.ring)}>
          <StatusDot status={overall.dot} className={page.overall === "partial_outage" ? "[&>span]:bg-warn" : undefined} />
          <span className={cn("text-md font-medium", overall.tone)}>{overall.text}</span>
          <span className="num ml-auto hidden text-xs text-muted sm:inline">Updated {formatDateTime(page.updatedAt)}</span>
        </div>

        <section className="mt-8 overflow-hidden rounded-md border border-line bg-raised">
          {page.monitors.map((m) => (
            <div key={m.id} className="border-b border-line px-4 py-4 last:border-b-0 sm:px-5">
              <div className="mb-3 flex items-center gap-2.5">
                <StatusDot status={m.status} size="sm" />
                <span className="truncate font-medium">{m.name}</span>
                <span className={cn("text-xs", m.status === "DOWN" ? "text-down" : m.status === "UP" ? "text-up" : "text-muted")}>
                  {m.status === "DOWN" ? "Down" : m.status === "UP" ? "Operational" : m.status === "PAUSED" ? "Paused" : "Pending"}
                </span>
                <span className="num ml-auto text-xs text-muted">{formatUptime(m.uptime90d, 3)} uptime</span>
              </div>
              <UptimeBars bars={m.bars} className="hidden sm:block" />
              <UptimeBars bars={m.bars.slice(-30)} className="sm:hidden" />
            </div>
          ))}
          {page.monitors.length === 0 && <p className="px-4 py-8 text-center text-sm text-muted">This page has no monitors yet.</p>}
        </section>

        <section className="mt-10">
          <h2 className="mb-3 text-sm font-medium">Incidents in the last 14 days</h2>
          {page.incidents.length === 0 ? (
            <p className="rounded-md border border-line px-4 py-5 text-sm text-muted">No incidents. Everything ran smoothly.</p>
          ) : (
            <ol className="overflow-hidden rounded-md border border-line bg-raised">
              {page.incidents.map((i) => (
                <li key={i.id} className="flex gap-3 border-b border-line px-4 py-3 last:border-b-0">
                  <span className={cn("mt-1.5 size-1.5 shrink-0 rounded-full", i.resolvedAt ? "bg-faint" : "bg-down")} />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                      <span className="font-medium">{i.monitorName}</span>
                      <span className={cn("num text-xs", i.resolvedAt ? "text-muted" : "text-down")}>
                        {i.resolvedAt ? `Resolved after ${formatDuration(i.durationSeconds ?? 0)}` : "Ongoing"}
                      </span>
                    </div>
                    <div className="text-sm text-muted">{i.cause}</div>
                    <div className="num mt-0.5 text-xs text-faint">{formatDateTime(i.startedAt)}</div>
                  </div>
                </li>
              ))}
            </ol>
          )}
        </section>

        <footer className="mt-12 flex items-center gap-1.5 text-xs text-faint">
          <LogoMark className="size-3.5" /> Monitored with Pulse
        </footer>
      </div>
    </div>
  );
}
