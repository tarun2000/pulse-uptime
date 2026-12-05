"use client";

import { Command } from "cmdk";
import { Bell, Globe, LogOut, Moon, Plus, Siren, Activity } from "lucide-react";
import { useTheme } from "next-themes";
import { useRouter } from "next/navigation";
import { useEffect, type ReactNode } from "react";
import * as D from "@radix-ui/react-dialog";
import { useMonitors } from "@/lib/queries";
import { hostOf } from "@/lib/utils";
import { Kbd, StatusDot } from "./ui/misc";

export function CommandPalette({ open, onOpenChange, onSignOut }: { open: boolean; onOpenChange: (v: boolean) => void; onSignOut: () => void }) {
  const router = useRouter();
  const { data: monitors } = useMonitors();
  const { resolvedTheme, setTheme } = useTheme();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "k" && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        onOpenChange(!open);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onOpenChange]);

  const run = (fn: () => void) => {
    onOpenChange(false);
    fn();
  };

  const Item = ({ value, onSelect, children, hint }: { value: string; onSelect: () => void; children: ReactNode; hint?: ReactNode }) => (
    <Command.Item
      value={value}
      onSelect={() => run(onSelect)}
      className="flex h-8 cursor-default items-center gap-2.5 rounded-sm px-2 text-sm aria-selected:bg-sunken [&>svg]:size-3.5 [&>svg]:text-muted"
    >
      {children}
      {hint && <span className="ml-auto">{hint}</span>}
    </Command.Item>
  );

  return (
    <D.Root open={open} onOpenChange={onOpenChange}>
      <D.Portal>
        <D.Overlay className="fixed inset-0 z-50 bg-black/50" />
        <D.Content className="fixed left-1/2 top-[14vh] z-50 w-[calc(100vw-32px)] max-w-lg -translate-x-1/2 overflow-hidden rounded-md border border-line bg-raised shadow-[0_24px_64px_rgb(0_0_0/0.45)]">
          <D.Title className="sr-only">Command palette</D.Title>
          <D.Description className="sr-only">Jump to a monitor or run an action</D.Description>
          <Command loop label="Command palette">
            <Command.Input autoFocus placeholder="Jump to a monitor or run a command…" className="h-11 w-full border-b border-line bg-transparent px-3 text-sm outline-none placeholder:text-faint" />
            <Command.List className="max-h-[50vh] overflow-y-auto p-1.5">
              <Command.Empty className="px-2 py-6 text-center text-sm text-muted">No matches.</Command.Empty>
              {!!monitors?.length && (
                <Command.Group heading="Monitors" className="[&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:text-2xs [&_[cmdk-group-heading]]:text-faint">
                  {monitors.map((m) => (
                    <Item key={m.id} value={`${m.name} ${m.url}`} onSelect={() => router.push(`/monitors/${m.id}`)} hint={<span className="font-mono text-2xs text-faint">{hostOf(m.url)}</span>}>
                      <StatusDot status={m.status} size="sm" />
                      <span className="truncate">{m.name}</span>
                    </Item>
                  ))}
                </Command.Group>
              )}
              <Command.Group heading="Go to" className="[&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:text-2xs [&_[cmdk-group-heading]]:text-faint">
                <Item value="monitors dashboard" onSelect={() => router.push("/monitors")}>
                  <Activity /> Monitors
                </Item>
                <Item value="incidents" onSelect={() => router.push("/incidents")}>
                  <Siren /> Incidents
                </Item>
                <Item value="status pages" onSelect={() => router.push("/status-pages")}>
                  <Globe /> Status pages
                </Item>
                <Item value="alerts channels notifications" onSelect={() => router.push("/alerts")}>
                  <Bell /> Alerts
                </Item>
              </Command.Group>
              <Command.Group heading="Actions" className="[&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:text-2xs [&_[cmdk-group-heading]]:text-faint">
                <Item value="new monitor create add" onSelect={() => router.push("/monitors/new")} hint={<Kbd>N</Kbd>}>
                  <Plus /> New monitor
                </Item>
                <Item value="toggle theme dark light" onSelect={() => setTheme(resolvedTheme === "dark" ? "light" : "dark")}>
                  <Moon /> Toggle theme
                </Item>
                <Item value="sign out log out" onSelect={onSignOut}>
                  <LogOut /> Sign out
                </Item>
              </Command.Group>
            </Command.List>
          </Command>
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}
