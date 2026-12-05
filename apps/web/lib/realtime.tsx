"use client";

import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { io, type Socket } from "socket.io-client";
import { toast } from "sonner";
import { formatDuration, type MonitorDTO, type RealtimeEvent } from "@pulse/shared";
import { REALTIME_URL, api, refreshSession } from "./api";
import { qk } from "./queries";

type ConnState = "connecting" | "live" | "offline";
const RealtimeContext = createContext<ConnState>("connecting");
export const useRealtimeState = () => useContext(RealtimeContext);

type CheckEvent = Extract<RealtimeEvent, { type: "check.completed" }>;

function applyCheck(m: MonitorDTO, e: CheckEvent): MonitorDTO {
  if (m.id !== e.monitorId) return m;
  return {
    ...m,
    status: m.isPaused ? m.status : e.status,
    consecutiveFailures: e.consecutiveFailures,
    lastCheckedAt: e.checkedAt,
    lastResponseTimeMs: e.responseTimeMs,
    lastStatusCode: e.statusCode,
    lastError: e.error,
    sparkline: [...m.sparkline, e.ok ? e.responseTimeMs : null].slice(-30),
  };
}

function handleCheck(qc: QueryClient, e: CheckEvent) {
  let statusChanged = false;
  qc.setQueryData<MonitorDTO[]>(qk.monitors, (list) =>
    list?.map((m) => {
      if (m.id === e.monitorId && m.status !== e.status) statusChanged = true;
      return applyCheck(m, e);
    }),
  );
  qc.setQueryData<MonitorDTO>(qk.monitor(e.monitorId), (m) => (m ? applyCheck(m, e) : m));
  void qc.invalidateQueries({ queryKey: ["monitor", e.monitorId, "checks"] });
  if (statusChanged) void qc.invalidateQueries({ queryKey: qk.overview });
}

/**
 * One Socket.IO connection per tab. Server events patch the TanStack Query cache directly,
 * so every screen that shows a monitor updates without refetching or polling.
 */
export function RealtimeProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const [state, setState] = useState<ConnState>("connecting");

  useEffect(() => {
    // The socket goes straight to the API (possibly another domain), so it authenticates with a
    // 2-minute token fetched through the first-party proxy. Called again on every reconnect.
    const socket: Socket = io(REALTIME_URL, {
      transports: ["websocket", "polling"],
      auth: (cb) => {
        api<{ token: string }>("/auth/socket-token")
          .then(({ token }) => cb({ token }))
          .catch(() => cb({}));
      },
    });

    socket.on("connect", () => setState("live"));
    socket.on("disconnect", () => setState("offline"));
    socket.on("connect_error", async (err) => {
      setState("offline");
      // Access token expired: refresh the session (sets a new cookie), then reconnect.
      if (err.message === "unauthorized" && (await refreshSession())) socket.connect();
    });

    socket.on("check.completed", (e: CheckEvent) => handleCheck(qc, e));
    socket.on("incident.opened", (e: Extract<RealtimeEvent, { type: "incident.opened" }>) => {
      toast.error(`${e.monitorName} is down`, { description: e.cause });
      void qc.invalidateQueries({ queryKey: ["incidents"] });
      void qc.invalidateQueries({ queryKey: qk.overview });
      void qc.invalidateQueries({ queryKey: qk.monitorIncidents(e.monitorId) });
      void qc.invalidateQueries({ queryKey: qk.deliveries });
    });
    socket.on("incident.resolved", (e: Extract<RealtimeEvent, { type: "incident.resolved" }>) => {
      toast.success(`${e.monitorName} recovered`, { description: `Down for ${formatDuration(e.durationSeconds)}` });
      void qc.invalidateQueries({ queryKey: ["incidents"] });
      void qc.invalidateQueries({ queryKey: qk.overview });
      void qc.invalidateQueries({ queryKey: qk.monitorIncidents(e.monitorId) });
      void qc.invalidateQueries({ queryKey: qk.deliveries });
    });

    return () => {
      socket.removeAllListeners();
      socket.disconnect();
    };
  }, [qc]);

  return <RealtimeContext.Provider value={state}>{children}</RealtimeContext.Provider>;
}
