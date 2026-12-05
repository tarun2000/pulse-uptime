"use client";

import { useQueryClient } from "@tanstack/react-query";
import { Activity, Bell, Globe, LogOut, Menu as MenuIcon, Search, Siren, X } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { api } from "@/lib/api";
import { useMe, useOverview } from "@/lib/queries";
import { RealtimeProvider, useRealtimeState } from "@/lib/realtime";
import { cn } from "@/lib/utils";
import { CommandPalette } from "./command-palette";
import { Logo } from "./logo";
import { ThemeToggle } from "./theme-toggle";
import { Kbd } from "./ui/misc";

const NAV = [
  { href: "/monitors", label: "Monitors", icon: Activity },
  { href: "/incidents", label: "Incidents", icon: Siren },
  { href: "/status-pages", label: "Status pages", icon: Globe },
  { href: "/alerts", label: "Alerts", icon: Bell },
];

function isTyping(e: KeyboardEvent) {
  const t = e.target as HTMLElement | null;
  return !!t && (t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName));
}

function LiveIndicator() {
  const state = useRealtimeState();
  const label = { live: "Live", connecting: "Connecting", offline: "Reconnecting" }[state];
  return (
    <div className="flex items-center gap-2 text-xs text-muted" title="Realtime connection">
      <span className={cn("size-1.5 rounded-full", state === "live" ? "bg-up" : state === "offline" ? "bg-down" : "bg-warn")} />
      {label}
    </div>
  );
}

function Sidebar({ onNavigate, onOpenPalette, onSignOut }: { onNavigate?: () => void; onOpenPalette: () => void; onSignOut: () => void }) {
  const pathname = usePathname();
  const { data: me } = useMe();
  const { data: overview } = useOverview();
  return (
    <div className="flex h-full flex-col">
      <div className="flex h-12 items-center justify-between px-4">
        <Logo href="/monitors" />
        <ThemeToggle />
      </div>
      <div className="px-3 pb-2">
        <button
          onClick={onOpenPalette}
          className="flex h-8 w-full items-center gap-2 rounded border border-line bg-sunken px-2.5 text-sm text-faint hover:border-line-strong hover:text-muted"
        >
          <Search className="size-3.5" />
          Search
          <span className="ml-auto flex gap-0.5">
            <Kbd>⌘</Kbd>
            <Kbd>K</Kbd>
          </span>
        </button>
      </div>
      <nav className="flex-1 space-y-px px-3 py-2" aria-label="Main">
        {NAV.map(({ href, label, icon: Icon }) => {
          const active = pathname === href || pathname.startsWith(`${href}/`);
          return (
            <Link
              key={href}
              href={href}
              onClick={onNavigate}
              aria-current={active ? "page" : undefined}
              className={cn(
                "group flex h-8 items-center gap-2.5 rounded px-2.5 text-sm transition-colors",
                active ? "bg-sunken text-fg shadow-[inset_2px_0_0_rgb(var(--accent))]" : "text-muted hover:bg-sunken/60 hover:text-fg",
              )}
            >
              <Icon className={cn("size-3.5", active ? "text-accent" : "text-faint group-hover:text-muted")} />
              {label}
              {href === "/incidents" && !!overview?.openIncidents && (
                <span className="num ml-auto rounded-sm bg-down/15 px-1.5 text-2xs font-medium text-down">{overview.openIncidents}</span>
              )}
            </Link>
          );
        })}
      </nav>
      <div className="space-y-3 border-t border-line px-4 py-3">
        <LiveIndicator />
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="truncate text-sm font-medium">{me?.name ?? " "}</div>
            <div className="truncate text-xs text-muted">{me?.email ?? " "}</div>
          </div>
          <button onClick={onSignOut} className="rounded p-1.5 text-muted hover:bg-sunken hover:text-fg" aria-label="Sign out" title="Sign out">
            <LogOut className="size-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
}

/** Shown to everyone browsing the shared demo account, which is read-only on the public deployment. */
function DemoBanner({ onSignOut }: { onSignOut: () => void }) {
  const { data: me } = useMe();
  if (me?.email !== "demo@pulse.dev") return null;
  return (
    <div className="border-b border-line bg-sunken/70">
      <div className="mx-auto flex max-w-[1120px] flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-2 text-xs sm:px-8">
        <span className="text-muted">
          {me.readOnly
            ? "You're in the shared demo account. These monitors are live; changes are turned off."
            : "You're in the shared demo account. These monitors are live."}
        </span>
        <button
          type="button"
          onClick={async () => {
            await onSignOut();
            window.location.href = "/signup";
          }}
          className="font-medium text-fg underline underline-offset-2"
        >
          Create your own account
        </button>
      </div>
    </div>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const router = useRouter();
  const qc = useQueryClient();
  const pathname = usePathname();
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);

  const signOut = useCallback(async () => {
    await api("/auth/logout", { method: "POST" }).catch(() => undefined);
    qc.clear();
    router.replace("/login");
  }, [qc, router]);

  useEffect(() => setMobileOpen(false), [pathname]);

  // Single-key shortcuts (ignored while typing).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e) || e.metaKey || e.ctrlKey || e.altKey || paletteOpen) return;
      if (e.key === "n" || e.key === "N") {
        e.preventDefault();
        router.push("/monitors/new");
      } else if (e.key === "/") {
        e.preventDefault();
        setPaletteOpen(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [router, paletteOpen]);

  return (
    <RealtimeProvider>
      <div className="flex min-h-dvh">
        <aside className="sticky top-0 hidden h-dvh w-[216px] shrink-0 border-r border-line bg-canvas md:block">
          <Sidebar onOpenPalette={() => setPaletteOpen(true)} onSignOut={signOut} />
        </aside>

        {mobileOpen && (
          <div className="fixed inset-0 z-40 md:hidden">
            <div className="absolute inset-0 bg-black/50" onClick={() => setMobileOpen(false)} />
            <aside className="absolute inset-y-0 left-0 w-[260px] border-r border-line bg-canvas">
              <button onClick={() => setMobileOpen(false)} className="absolute right-2 top-12 rounded p-1.5 text-muted" aria-label="Close menu">
                <X className="size-4" />
              </button>
              <Sidebar onNavigate={() => setMobileOpen(false)} onOpenPalette={() => setPaletteOpen(true)} onSignOut={signOut} />
            </aside>
          </div>
        )}

        <div className="min-w-0 flex-1">
          <header className="sticky top-0 z-30 flex h-12 items-center justify-between border-b border-line bg-canvas/90 px-4 backdrop-blur md:hidden">
            <button onClick={() => setMobileOpen(true)} className="-ml-1.5 rounded p-1.5 text-muted" aria-label="Open menu">
              <MenuIcon className="size-4" />
            </button>
            <Logo href="/monitors" />
            <button onClick={() => setPaletteOpen(true)} className="-mr-1.5 rounded p-1.5 text-muted" aria-label="Search">
              <Search className="size-4" />
            </button>
          </header>
          <DemoBanner onSignOut={signOut} />
          <main className="mx-auto w-full max-w-[1120px] px-4 py-6 sm:px-8 sm:py-8">{children}</main>
        </div>
      </div>
      <CommandPalette open={paletteOpen} onOpenChange={setPaletteOpen} onSignOut={signOut} />
    </RealtimeProvider>
  );
}
