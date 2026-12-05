"use client";

import { MoreHorizontal, Pause, Pencil, Play, RefreshCw, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { MonitorDTO } from "@pulse/shared";
import { useMonitorActions } from "@/hooks/use-monitor-actions";
import { Button } from "./ui/button";
import { Dialog, DialogContent } from "./ui/dialog";
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "./ui/dropdown";

export function MonitorMenu({ monitor, trigger }: { monitor: MonitorDTO; trigger?: React.ReactNode }) {
  const router = useRouter();
  const { pause, resume, remove, checkNow } = useMonitorActions();
  const [confirm, setConfirm] = useState(false);
  return (
    <>
      <Menu>
        <MenuTrigger asChild>
          {trigger ?? (
            <button className="rounded p-1 text-faint hover:bg-sunken hover:text-fg" aria-label={`Actions for ${monitor.name}`} onClick={(e) => e.stopPropagation()}>
              <MoreHorizontal className="size-4" />
            </button>
          )}
        </MenuTrigger>
        <MenuContent>
          {!monitor.isPaused && (
            <MenuItem onSelect={() => checkNow.mutate(monitor)}>
              <RefreshCw /> Check now
            </MenuItem>
          )}
          <MenuItem onSelect={() => router.push(`/monitors/${monitor.id}/edit`)}>
            <Pencil /> Edit
          </MenuItem>
          {monitor.isPaused ? (
            <MenuItem onSelect={() => resume.mutate(monitor)}>
              <Play /> Resume
            </MenuItem>
          ) : (
            <MenuItem onSelect={() => pause.mutate(monitor)}>
              <Pause /> Pause
            </MenuItem>
          )}
          <MenuSeparator />
          <MenuItem danger onSelect={() => setConfirm(true)}>
            <Trash2 /> Delete
          </MenuItem>
        </MenuContent>
      </Menu>
      <Dialog open={confirm} onOpenChange={setConfirm}>
        <DialogContent title={`Delete ${monitor.name}?`} description="Its check history, incidents and status page entries are deleted too. This can't be undone.">
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setConfirm(false)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              onClick={() => {
                setConfirm(false);
                remove.mutate(monitor);
              }}
            >
              Delete monitor
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
