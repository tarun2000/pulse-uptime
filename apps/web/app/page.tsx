import Link from "next/link";
import { LandingDemo } from "@/components/landing-demo";
import { Logo } from "@/components/logo";
import { ThemeToggle } from "@/components/theme-toggle";
import { buttonClass } from "@/components/ui/button";

const PIPELINE = [
  { step: "Schedule", body: "Due monitors are claimed once per interval, even with many schedulers running." },
  { step: "Check", body: "A worker requests the URL with a fresh connection, a hard timeout and SSRF guards." },
  { step: "Confirm", body: "One failure is a blip. The second failure in a row marks the monitor down." },
  { step: "Alert", body: "An incident opens and each channel is notified exactly once, with retries." },
  { step: "Recover", body: "The next success closes the incident with its duration and sends the all-clear." },
];

const SPECS: Array<[string, string]> = [
  ["Check intervals", "30 seconds, 1 minute or 5 minutes. GET or HEAD, custom status codes, optional keyword match."],
  ["Alert channels", "Email, Telegram and signed webhooks. Delivered through a queue with retries and idempotency keys."],
  ["TLS certificates", "Expiry is read on every HTTPS monitor. You get one warning 14 days before a certificate lapses."],
  ["History", "Raw checks for 7 days, hourly rollups after that. Response time, p95 and uptime for 24h, 7d and 30d."],
  ["Status pages", "A public page per product with 90 days of uptime bars and recent incidents. No sign-in to view."],
  ["Live dashboard", "Results stream over WebSockets. Nothing to refresh; a monitor turns red the moment it's confirmed down."],
];

export default function LandingPage() {
  return (
    <div className="min-h-dvh">
      <header className="mx-auto flex h-14 max-w-[1120px] items-center justify-between px-4 sm:px-8">
        <Logo />
        <nav className="flex items-center gap-1 text-sm">
          <Link href="/status/demo" className="hidden rounded px-2.5 py-1.5 text-muted hover:text-fg sm:inline-block">
            Example status page
          </Link>
          <Link href="/login" className="rounded px-2.5 py-1.5 text-muted hover:text-fg">
            Sign in
          </Link>
          <ThemeToggle className="ml-1" />
        </nav>
      </header>

      <main>
        <section className="mx-auto max-w-[1120px] px-4 pb-16 pt-14 sm:px-8 sm:pt-20">
          <div className="max-w-[640px]">
            <h1 className="text-[34px] font-semibold leading-[1.08] tracking-[-0.035em] sm:text-2xl">
              Uptime checks every 30 seconds. Alerts only when it&apos;s really down.
            </h1>
            <p className="mt-5 max-w-[540px] text-md leading-7 text-muted">
              Pulse requests your endpoints on a schedule, confirms a failure before it pages anyone, opens an incident, notifies your team once, and
              closes it the moment the site recovers.
            </p>
            <div className="mt-8 flex flex-wrap items-center gap-3">
              <Link href="/signup" className={buttonClass({ variant: "primary", size: "lg" })}>
                Start monitoring
              </Link>
              <Link href="/login" className={buttonClass({ variant: "secondary", size: "lg" })}>
                Open the demo account
              </Link>
            </div>
          </div>

          <div className="mt-14">
            <LandingDemo />
            <p className="mt-3 text-xs text-faint">Simulation of the dashboard. Watch checkout-api fail twice before it&apos;s marked down.</p>
          </div>
        </section>

        <section className="border-t border-line">
          <div className="mx-auto max-w-[1120px] px-4 py-16 sm:px-8">
            <h2 className="text-lg font-semibold tracking-[-0.01em]">From a failed request to a closed incident</h2>
            <ol className="mt-8 grid gap-px overflow-hidden rounded-md border border-line bg-line sm:grid-cols-2 lg:grid-cols-5">
              {PIPELINE.map((p, i) => (
                <li key={p.step} className="bg-canvas p-4">
                  <div className="flex items-baseline gap-2">
                    <span className="num text-xs text-faint">{i + 1}</span>
                    <span className="font-medium">{p.step}</span>
                  </div>
                  <p className="mt-2 text-sm leading-6 text-muted">{p.body}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section className="border-t border-line">
          <div className="mx-auto grid max-w-[1120px] gap-10 px-4 py-16 sm:px-8 lg:grid-cols-[280px_1fr]">
            <div>
              <h2 className="text-lg font-semibold tracking-[-0.01em]">What you get</h2>
              <p className="mt-2 text-sm text-muted">Everything runs from one <code className="font-mono text-xs text-fg">docker compose up</code>.</p>
            </div>
            <dl className="grid gap-x-10 gap-y-7 sm:grid-cols-2">
              {SPECS.map(([term, desc]) => (
                <div key={term} className="border-t border-line pt-4">
                  <dt className="font-medium">{term}</dt>
                  <dd className="mt-1.5 text-sm leading-6 text-muted">{desc}</dd>
                </div>
              ))}
            </dl>
          </div>
        </section>

        <section className="border-t border-line">
          <div className="mx-auto flex max-w-[1120px] flex-wrap items-center justify-between gap-4 px-4 py-12 sm:px-8">
            <p className="text-md font-medium">Add your first monitor in under a minute.</p>
            <Link href="/signup" className={buttonClass({ variant: "primary", size: "lg" })}>
              Create an account
            </Link>
          </div>
        </section>
      </main>

      <footer className="border-t border-line">
        <div className="mx-auto flex max-w-[1120px] items-center justify-between px-4 py-6 text-xs text-faint sm:px-8">
          <span>Pulse, open-source uptime monitoring</span>
          <Link href="/status/demo" className="hover:text-fg">
            Status
          </Link>
        </div>
      </footer>
    </div>
  );
}
