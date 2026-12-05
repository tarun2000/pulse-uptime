import { Github } from "lucide-react";
import Link from "next/link";
import type { DailyBar } from "@pulse/shared";
import { LandingDemo } from "@/components/landing-demo";
import { LiveDemo } from "@/components/live-demo";
import { Logo } from "@/components/logo";
import { ThemeToggle } from "@/components/theme-toggle";
import { buttonClass } from "@/components/ui/button";
import { UptimeBars } from "@/components/uptime-bars";
import { ARCHITECTURE_URL, GITHUB_URL } from "@/lib/site";
import { cn } from "@/lib/utils";

/** What actually happens during an outage, second by second. These are the real rules. */
const TIMELINE: Array<{ t: string; tone: "muted" | "warn" | "down" | "up"; title: string; body: string }> = [
  { t: "03:12:04", tone: "warn", title: "A check fails", body: "checkout-api returns HTTP 503. One failure could be a blip, so Pulse waits for the next check before paging anyone." },
  { t: "03:12:34", tone: "down", title: "Confirmed down", body: "The second failure in a row marks it down. An incident opens in the same database transaction that records the result." },
  { t: "03:12:35", tone: "muted", title: "Your team is told, once", body: "Email, Telegram and webhooks fire from their own queue with retries. A retry never sends a second alert." },
  { t: "03:12:35", tone: "muted", title: "Everyone sees it", body: "The dashboard turns red without a refresh, and your public status page reports the outage to customers." },
  { t: "03:19:05", tone: "up", title: "Recovered", body: "The first successful check closes the incident, records 7m 1s of downtime and sends the all-clear." },
];

const GUARANTEES: Array<[string, string]> = [
  ["No duplicate checks", "Run as many workers as you like. Each monitor is checked once per interval, guaranteed by row locks and deterministic job IDs."],
  ["No duplicate alerts", "Alerts are written in the same transaction as the incident, claimed with a lease and sent with an idempotency key."],
  ["No false alarms from blips", "A monitor goes down after two consecutive failures, never one, and comes back on the first success."],
  ["Can't be aimed at your network", "URLs that resolve to private or cloud-metadata addresses are refused at connect time, redirects included."],
];

// A believable 90 days for the status page preview: mostly green, two short incidents.
const PREVIEW_BARS: DailyBar[] = Array.from({ length: 90 }, (_, i) => {
  const date = new Date(Date.UTC(2026, 8, 6) + i * 86_400_000).toISOString().slice(0, 10);
  if (i === 23) return { date, uptime: 99.72, totalChecks: 2880, incidents: 1, downtimeSeconds: 242 };
  if (i === 61) return { date, uptime: 98.1, totalChecks: 2880, incidents: 2, downtimeSeconds: 1640 };
  return { date, uptime: 100, totalChecks: 2880, incidents: 0, downtimeSeconds: 0 };
});

const toneText = { muted: "text-muted", warn: "text-warn", down: "text-down", up: "text-up" } as const;
const toneDot = { muted: "bg-line-strong", warn: "bg-warn", down: "bg-down", up: "bg-up" } as const;

export default function LandingPage() {
  return (
    <div className="min-h-dvh overflow-x-hidden">
      <header className="mx-auto flex h-14 max-w-[1120px] items-center justify-between px-4 sm:px-8">
        <Logo />
        <nav className="flex items-center gap-1 text-sm">
          <a href="#live" className="hidden rounded px-2.5 py-1.5 text-muted hover:text-fg md:inline-block">
            Live demo
          </a>
          <Link href="/status/demo" className="hidden rounded px-2.5 py-1.5 text-muted hover:text-fg md:inline-block">
            Status page
          </Link>
          <a href={GITHUB_URL} className="hidden items-center gap-1.5 rounded px-2.5 py-1.5 text-muted hover:text-fg sm:inline-flex">
            <Github className="size-4" aria-hidden />
            GitHub
          </a>
          <Link href="/login" className="rounded px-2.5 py-1.5 text-muted hover:text-fg">
            Sign in
          </Link>
          <ThemeToggle className="ml-1" />
        </nav>
      </header>

      <main>
        {/* Hero */}
        <section className="mx-auto max-w-[1120px] px-4 pb-20 pt-14 sm:px-8 sm:pt-24">
          <h1 className="max-w-[860px] text-[40px] font-semibold leading-[1.02] tracking-[-0.045em] sm:text-3xl">
            Your API broke at <span className="num tracking-[-0.06em]">03:12:04</span>.
            <br />
            <span className="text-muted">
              You knew at <span className="num tracking-[-0.06em]">03:12:35</span>.
            </span>
          </h1>
          <p className="mt-7 max-w-[560px] text-md leading-7 text-muted">
            Pulse checks your sites and APIs every 30 seconds, confirms a failure before it wakes anyone, alerts your team exactly once, and tells your
            customers on a public status page.
          </p>
          <div className="mt-9 flex flex-wrap items-center gap-3">
            <Link href="/login?demo=1" className={buttonClass({ variant: "primary", size: "lg" })}>
              Open the live dashboard
            </Link>
            <Link href="/signup" className={buttonClass({ variant: "secondary", size: "lg" })}>
              Create a free account
            </Link>
          </div>
          <p className="mt-4 text-xs text-faint">No sign-up needed for the demo. It&apos;s a real account with 8 monitors and 90 days of history.</p>

          <div className="relative mt-16">
            <LandingDemo />
          </div>
        </section>

        {/* Signature: the real demo server */}
        <section id="live" className="scroll-mt-8 border-t border-line bg-sunken/60">
          <div className="mx-auto max-w-[1120px] px-4 py-20 sm:px-8">
            <div className="grid gap-6 lg:grid-cols-[1fr_1fr] lg:items-end">
              <h2 className="text-xl font-semibold tracking-[-0.03em] sm:text-[36px] sm:leading-[40px]">Go on, break our server.</h2>
              <p className="max-w-[460px] text-sm leading-6 text-muted">
                This is not a recording. Below is a real server that Pulse is monitoring right now. Take it down and watch the failure get confirmed, the
                incident open and the recovery close it.
              </p>
            </div>
            <div className="mt-10">
              <LiveDemo />
            </div>
          </div>
        </section>

        {/* Anatomy of an outage */}
        <section className="border-t border-line">
          <div className="mx-auto grid max-w-[1120px] gap-12 px-4 py-20 sm:px-8 lg:grid-cols-[320px_1fr]">
            <div>
              <h2 className="text-lg font-semibold tracking-[-0.02em]">Thirty seconds from failure to page</h2>
              <p className="mt-3 text-sm leading-6 text-muted">What happens, in order, when one of your endpoints stops answering at three in the morning.</p>
            </div>
            <ol className="relative">
              <span className="absolute bottom-3 left-[95.5px] top-3 w-px bg-line sm:left-[111.5px]" aria-hidden />
              {TIMELINE.map((e, i) => (
                <li key={i} className="relative grid grid-cols-[72px_24px_1fr] gap-x-3 pb-8 last:pb-0 sm:grid-cols-[88px_24px_1fr]">
                  <span className={cn("num pt-px text-right text-xs", toneText[e.tone])}>{e.t}</span>
                  <span className="flex justify-center pt-1">
                    <span className={cn("relative size-2.5 rounded-full ring-4 ring-canvas", toneDot[e.tone])} />
                  </span>
                  <div>
                    <div className="font-medium">{e.title}</div>
                    <p className="mt-1 max-w-[520px] text-sm leading-6 text-muted">{e.body}</p>
                  </div>
                </li>
              ))}
            </ol>
          </div>
        </section>

        {/* What people actually see */}
        <section className="border-t border-line">
          <div className="mx-auto max-w-[1120px] px-4 py-20 sm:px-8">
            <h2 className="max-w-[520px] text-lg font-semibold tracking-[-0.02em]">What your team gets, and what your customers see</h2>
            <div className="mt-10 grid gap-4 lg:grid-cols-[5fr_7fr]">
              {/* Alert email */}
              <figure className="flex flex-col">
                <div className="flex-1 rounded-lg border border-line bg-raised">
                  <div className="flex items-center justify-between border-b border-line px-4 py-2.5 text-xs text-muted">
                    <span className="font-medium text-fg">[DOWN] checkout-api</span>
                    <span className="num">03:12</span>
                  </div>
                  <div className="p-4">
                    <div className="flex items-center gap-2 font-medium">
                      <span className="size-2 rounded-full bg-down" />
                      checkout-api is down
                    </div>
                    <dl className="mt-3 grid grid-cols-[88px_1fr] gap-y-1.5 text-xs">
                      <dt className="text-muted">URL</dt>
                      <dd className="truncate font-mono">https://api.acme.dev/v1/health</dd>
                      <dt className="text-muted">Cause</dt>
                      <dd className="font-mono">HTTP 503 Service Unavailable</dd>
                      <dt className="text-muted">Since</dt>
                      <dd className="font-mono">Tue, 03:12:34 UTC</dd>
                    </dl>
                    <div className="mt-4 border-t border-line pt-3 text-xs text-muted">Also sent to #incidents on Telegram and your webhook.</div>
                  </div>
                </div>
                <figcaption className="mt-3 text-sm text-muted">
                  <span className="font-medium text-fg">One alert per outage.</span> Then one all-clear with the downtime.
                </figcaption>
              </figure>

              {/* Status page */}
              <figure className="flex flex-col">
                <div className="flex-1 rounded-lg border border-line bg-raised p-5">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold tracking-[-0.01em]">Acme status</span>
                    <span className="flex items-center gap-2 text-xs font-medium text-up">
                      <span className="size-2 rounded-full bg-up" />
                      All systems operational
                    </span>
                  </div>
                  <div className="mt-6 flex items-baseline justify-between text-sm">
                    <span className="font-medium">Checkout API</span>
                    <span className="num text-xs text-muted">99.98% uptime</span>
                  </div>
                  <UptimeBars bars={PREVIEW_BARS} className="mt-2" />
                </div>
                <figcaption className="mt-3 text-sm text-muted">
                  <span className="font-medium text-fg">A public status page</span> with 90 days of history. Hover a day to see what happened.{" "}
                  <Link href="/status/demo" className="text-fg underline underline-offset-2">
                    See a live one
                  </Link>
                </figcaption>
              </figure>
            </div>

            <dl className="mt-14 grid gap-x-10 gap-y-6 text-sm sm:grid-cols-3">
              <div>
                <dt className="font-medium">Checks your way</dt>
                <dd className="mt-1 leading-6 text-muted">Every 30s, 1m or 5m. GET or HEAD, expected status codes, and a keyword the page must contain.</dd>
              </div>
              <div>
                <dt className="font-medium">History that stays fast</dt>
                <dd className="mt-1 leading-6 text-muted">Response time, p95 and uptime for 24 hours, 7 days and 30 days, from hourly rollups.</dd>
              </div>
              <div>
                <dt className="font-medium">Certificates watched</dt>
                <dd className="mt-1 leading-6 text-muted">You get one warning 14 days before a TLS certificate expires, not the day after.</dd>
              </div>
            </dl>
          </div>
        </section>

        {/* Engineering */}
        <section className="border-t border-line bg-sunken/60">
          <div className="mx-auto max-w-[1120px] px-4 py-20 sm:px-8">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <h2 className="max-w-[560px] text-lg font-semibold tracking-[-0.02em]">Built so the monitor is never the thing that&apos;s broken</h2>
              <a href={ARCHITECTURE_URL} className="text-sm text-muted underline underline-offset-2 hover:text-fg">
                Read the architecture
              </a>
            </div>
            <dl className="mt-10 grid gap-px overflow-hidden rounded-lg border border-line bg-line sm:grid-cols-2">
              {GUARANTEES.map(([title, body]) => (
                <div key={title} className="bg-canvas p-5">
                  <dt className="font-medium">{title}</dt>
                  <dd className="mt-1.5 text-sm leading-6 text-muted">{body}</dd>
                </div>
              ))}
            </dl>
            <p className="mt-6 text-sm text-muted">
              Next.js, Fastify, PostgreSQL, Redis and BullMQ. Open source, with 100+ tests and a one-command Docker setup.
            </p>
          </div>
        </section>

        {/* Close */}
        <section className="border-t border-line">
          <div className="mx-auto max-w-[1120px] px-4 py-20 sm:px-8">
            <h2 className="max-w-[640px] text-xl font-semibold tracking-[-0.03em] sm:text-[36px] sm:leading-[40px]">
              Add your first monitor now. Get paged the next time it matters.
            </h2>
            <div className="mt-8 flex flex-wrap gap-3">
              <Link href="/signup" className={buttonClass({ variant: "primary", size: "lg" })}>
                Create a free account
              </Link>
              <a href={GITHUB_URL} className={buttonClass({ variant: "secondary", size: "lg" })}>
                <Github aria-hidden />
                View the source
              </a>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-line">
        <div className="mx-auto flex max-w-[1120px] flex-wrap items-center justify-between gap-3 px-4 py-6 text-xs text-faint sm:px-8">
          <span>Pulse, open-source uptime monitoring</span>
          <span className="flex gap-4">
            <Link href="/status/demo" className="hover:text-fg">
              Status
            </Link>
            <a href={GITHUB_URL} className="hover:text-fg">
              GitHub
            </a>
          </span>
        </div>
      </footer>
    </div>
  );
}
