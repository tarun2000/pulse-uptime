import { useQuery } from "@tanstack/react-query";
import type {
  AlertChannelDTO,
  AlertDeliveryDTO,
  CheckResultDTO,
  DailyBar,
  IncidentDTO,
  MonitorDTO,
  MonitorStatsDTO,
  OverviewDTO,
  Paginated,
  PublicUser,
  Range,
  StatusPageDTO,
} from "@pulse/shared";
import { api } from "./api";

export const qk = {
  me: ["me"] as const,
  monitors: ["monitors"] as const,
  monitor: (id: string) => ["monitor", id] as const,
  stats: (id: string, range: Range) => ["monitor", id, "stats", range] as const,
  daily: (id: string) => ["monitor", id, "daily"] as const,
  checks: (id: string, filter: string) => ["monitor", id, "checks", filter] as const,
  monitorIncidents: (id: string) => ["monitor", id, "incidents"] as const,
  overview: ["overview"] as const,
  incidents: (status: string) => ["incidents", status] as const,
  channels: ["channels"] as const,
  deliveries: ["deliveries"] as const,
  statusPages: ["status-pages"] as const,
  config: ["config"] as const,
};

export const useMe = () => useQuery({ queryKey: qk.me, queryFn: () => api<{ user: PublicUser }>("/auth/me").then((r) => r.user), staleTime: 60_000 });
export const useMonitors = () => useQuery({ queryKey: qk.monitors, queryFn: () => api<{ items: MonitorDTO[] }>("/monitors").then((r) => r.items) });
export const useMonitor = (id: string) =>
  useQuery({ queryKey: qk.monitor(id), queryFn: () => api<{ monitor: MonitorDTO }>(`/monitors/${id}`).then((r) => r.monitor) });
export const useMonitorStats = (id: string, range: Range) =>
  useQuery({ queryKey: qk.stats(id, range), queryFn: () => api<MonitorStatsDTO>(`/monitors/${id}/stats?range=${range}`), placeholderData: (prev) => prev, refetchInterval: 60_000 });
export const useDailyBars = (id: string) =>
  useQuery({ queryKey: qk.daily(id), queryFn: () => api<{ bars: DailyBar[] }>(`/monitors/${id}/daily?days=90`).then((r) => r.bars), staleTime: 5 * 60_000 });
export const useOverview = () => useQuery({ queryKey: qk.overview, queryFn: () => api<OverviewDTO>("/overview"), refetchInterval: 60_000 });
export const useIncidents = (status: "all" | "open" | "resolved") =>
  useQuery({ queryKey: qk.incidents(status), queryFn: () => api<Paginated<IncidentDTO>>(`/incidents?status=${status}&limit=100`) });
export const useMonitorIncidents = (id: string) =>
  useQuery({ queryKey: qk.monitorIncidents(id), queryFn: () => api<Paginated<IncidentDTO>>(`/monitors/${id}/incidents?limit=20`) });
export const useChannels = () => useQuery({ queryKey: qk.channels, queryFn: () => api<{ items: AlertChannelDTO[] }>("/alert-channels").then((r) => r.items) });
export const useDeliveries = () =>
  useQuery({ queryKey: qk.deliveries, queryFn: () => api<{ items: AlertDeliveryDTO[] }>("/alert-deliveries?limit=30").then((r) => r.items), refetchInterval: 10_000 });
export const useStatusPages = () => useQuery({ queryKey: qk.statusPages, queryFn: () => api<{ items: StatusPageDTO[] }>("/status-pages").then((r) => r.items) });
export const useServerConfig = () => useQuery({ queryKey: qk.config, queryFn: () => api<{ telegramEnabled: boolean }>("/config"), staleTime: Infinity });

export type ChecksPage = Paginated<CheckResultDTO>;
