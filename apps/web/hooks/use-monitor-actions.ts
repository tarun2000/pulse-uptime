"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import type { MonitorDTO } from "@pulse/shared";
import { api } from "@/lib/api";
import { qk } from "@/lib/queries";

/**
 * Pause / resume / delete with optimistic updates: the UI changes immediately, and rolls back
 * (with a toast) if the server says no.
 */
export function useMonitorActions() {
  const qc = useQueryClient();
  const router = useRouter();

  const patchCaches = (id: string, fn: (m: MonitorDTO) => MonitorDTO | null) => {
    const prevList = qc.getQueryData<MonitorDTO[]>(qk.monitors);
    const prevOne = qc.getQueryData<MonitorDTO>(qk.monitor(id));
    qc.setQueryData<MonitorDTO[]>(qk.monitors, (list) => list?.flatMap((m) => (m.id === id ? (fn(m) ?? []) : [m])));
    qc.setQueryData<MonitorDTO>(qk.monitor(id), (m) => (m ? (fn(m) ?? m) : m));
    return () => {
      qc.setQueryData(qk.monitors, prevList);
      qc.setQueryData(qk.monitor(id), prevOne);
    };
  };

  const settle = () => {
    void qc.invalidateQueries({ queryKey: qk.monitors });
    void qc.invalidateQueries({ queryKey: qk.overview });
    void qc.invalidateQueries({ queryKey: ["incidents"] });
  };

  const pause = useMutation({
    mutationFn: (m: MonitorDTO) => api(`/monitors/${m.id}/pause`, { method: "POST" }),
    onMutate: (m) => patchCaches(m.id, (x) => ({ ...x, isPaused: true, status: "PAUSED" })),
    onError: (err, m, rollback) => {
      rollback?.();
      toast.error(`Couldn't pause ${m.name}`, { description: (err as Error).message });
    },
    onSuccess: (_d, m) => toast(`Paused ${m.name}`, { description: "No checks will run until you resume it." }),
    onSettled: settle,
  });

  const resume = useMutation({
    mutationFn: (m: MonitorDTO) => api(`/monitors/${m.id}/resume`, { method: "POST" }),
    onMutate: (m) => patchCaches(m.id, (x) => ({ ...x, isPaused: false, status: "PENDING", consecutiveFailures: 0 })),
    onError: (err, m, rollback) => {
      rollback?.();
      toast.error(`Couldn't resume ${m.name}`, { description: (err as Error).message });
    },
    onSuccess: (_d, m) => toast(`Resumed ${m.name}`, { description: "The first check runs within a few seconds." }),
    onSettled: settle,
  });

  const remove = useMutation({
    mutationFn: (m: MonitorDTO) => api(`/monitors/${m.id}`, { method: "DELETE" }),
    onMutate: (m) => patchCaches(m.id, () => null),
    onError: (err, m, rollback) => {
      rollback?.();
      toast.error(`Couldn't delete ${m.name}`, { description: (err as Error).message });
    },
    onSuccess: (_d, m) => {
      toast(`Deleted ${m.name}`);
      qc.removeQueries({ queryKey: qk.monitor(m.id) });
      router.push("/monitors");
    },
    onSettled: settle,
  });

  const checkNow = useMutation({
    mutationFn: (m: MonitorDTO) => api(`/monitors/${m.id}/check-now`, { method: "POST" }),
    onSuccess: (_d, m) => toast(`Checking ${m.name}`, { description: "The result will appear here in a moment." }),
    onError: (err) => toast.error("Couldn't queue a check", { description: (err as Error).message }),
  });

  return { pause, resume, remove, checkNow };
}
