"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Bell, Mail, Plus, Send, Trash2, Webhook } from "lucide-react";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { alertChannelSchema, type AlertChannelDTO, type AlertChannelType } from "@pulse/shared";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Field, Input, Select } from "@/components/ui/input";
import { EmptyState, ErrorState, PageHeader, Skeleton } from "@/components/ui/misc";
import { Switch } from "@/components/ui/switch";
import { ApiError, api } from "@/lib/api";
import { qk, useChannels, useDeliveries, useServerConfig } from "@/lib/queries";
import { cn, timeAgo } from "@/lib/utils";

const TYPE_LABEL: Record<AlertChannelType, string> = { EMAIL: "Email", TELEGRAM: "Telegram", WEBHOOK: "Webhook" };
const EVENT_LABEL = { MONITOR_DOWN: "Down", MONITOR_UP: "Recovered", SSL_EXPIRING: "TLS expiring", TEST: "Test" } as const;

function TelegramIcon() {
  return <Send />;
}
const TYPE_ICON: Record<AlertChannelType, () => React.ReactNode> = { EMAIL: () => <Mail />, TELEGRAM: TelegramIcon, WEBHOOK: () => <Webhook /> };

function channelTarget(c: AlertChannelDTO) {
  return c.config.email ?? c.config.url ?? (c.config.chatId ? `chat ${c.config.chatId}` : "");
}

function AddChannelDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (v: boolean) => void }) {
  const qc = useQueryClient();
  const { data: cfg } = useServerConfig();
  const [type, setType] = useState<AlertChannelType>("EMAIL");
  const [name, setName] = useState("");
  const [target, setTarget] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});

  const configKey = type === "EMAIL" ? "email" : type === "WEBHOOK" ? "url" : "chatId";
  const create = useMutation({
    mutationFn: (body: unknown) => api("/alert-channels", { method: "POST", body }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: qk.channels });
      toast.success("Channel added", { description: "Send a test alert to check it works." });
      onOpenChange(false);
      setName("");
      setTarget("");
    },
    onError: (err) => {
      if (err instanceof ApiError) setErrors({ ...err.fields, _: err.message });
    },
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    const parsed = alertChannelSchema.safeParse({ type, name: name || TYPE_LABEL[type], config: { [configKey]: target } });
    if (!parsed.success) {
      setErrors(Object.fromEntries(parsed.error.issues.map((i) => [i.path.join("."), i.message])));
      return;
    }
    setErrors({});
    create.mutate(parsed.data);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title="Add alert channel" description="Pulse notifies every enabled channel when a monitor goes down, recovers, or its certificate is about to expire.">
        <form onSubmit={submit} className="space-y-4" noValidate>
          <Field label="Type" htmlFor="type">
            <Select id="type" value={type} onChange={(e) => { setType(e.target.value as AlertChannelType); setTarget(""); setErrors({}); }}>
              <option value="EMAIL">Email</option>
              <option value="WEBHOOK">Webhook</option>
              <option value="TELEGRAM" disabled={!cfg?.telegramEnabled}>
                Telegram{cfg?.telegramEnabled ? "" : " (set TELEGRAM_BOT_TOKEN to enable)"}
              </option>
            </Select>
          </Field>
          <Field label="Name" htmlFor="cname" error={errors.name}>
            <Input id="cname" value={name} onChange={(e) => setName(e.target.value)} placeholder={type === "EMAIL" ? "On-call inbox" : type === "WEBHOOK" ? "Incident bot" : "Ops group"} />
          </Field>
          <Field
            label={type === "EMAIL" ? "Email address" : type === "WEBHOOK" ? "Webhook URL" : "Chat ID"}
            htmlFor="target"
            error={errors[`config.${configKey}`]}
            hint={
              type === "WEBHOOK"
                ? "Receives a signed JSON POST. Verify X-Pulse-Signature with your signing secret."
                : type === "TELEGRAM"
                  ? "Message your bot, then read the chat ID from getUpdates."
                  : undefined
            }
          >
            <Input id="target" mono={type !== "EMAIL"} value={target} onChange={(e) => setTarget(e.target.value)} placeholder={type === "EMAIL" ? "oncall@example.com" : type === "WEBHOOK" ? "https://hooks.example.com/pulse" : "-1001234567890"} aria-invalid={!!errors[`config.${configKey}`]} />
          </Field>
          {errors._ && !errors[`config.${configKey}`] && <p className="text-xs text-down">{errors._}</p>}
          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" loading={create.isPending}>
              Add channel
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export default function AlertsPage() {
  const qc = useQueryClient();
  const { data: channels, isLoading, error, refetch } = useChannels();
  const { data: deliveries } = useDeliveries();
  const [adding, setAdding] = useState(false);

  const toggle = useMutation({
    mutationFn: (c: AlertChannelDTO) => api(`/alert-channels/${c.id}`, { method: "PATCH", body: { enabled: !c.enabled } }),
    onMutate: (c) => {
      const prev = qc.getQueryData<AlertChannelDTO[]>(qk.channels);
      qc.setQueryData<AlertChannelDTO[]>(qk.channels, (list) => list?.map((x) => (x.id === c.id ? { ...x, enabled: !x.enabled } : x)));
      return () => qc.setQueryData(qk.channels, prev);
    },
    onError: (err, _c, rollback) => {
      rollback?.();
      toast.error("Couldn't update the channel", { description: (err as Error).message });
    },
  });
  const remove = useMutation({
    mutationFn: (c: AlertChannelDTO) => api(`/alert-channels/${c.id}`, { method: "DELETE" }),
    onSuccess: (_d, c) => {
      void qc.invalidateQueries({ queryKey: qk.channels });
      toast(`Removed ${c.name}`);
    },
  });
  const test = useMutation({
    mutationFn: (c: AlertChannelDTO) => api(`/alert-channels/${c.id}/test`, { method: "POST" }),
    onSuccess: (_d, c) => {
      toast.success(`Test alert queued for ${c.name}`, { description: c.type === "EMAIL" ? "In development, open Mailpit at localhost:8025." : undefined });
      setTimeout(() => void qc.invalidateQueries({ queryKey: qk.deliveries }), 1500);
    },
    onError: (err) => toast.error("Couldn't send a test", { description: (err as Error).message }),
  });

  return (
    <>
      <PageHeader
        title="Alerts"
        description="Where Pulse sends notifications. Every alert is delivered once per channel, with retries."
        actions={
          <Button variant="primary" onClick={() => setAdding(true)}>
            <Plus /> Add channel
          </Button>
        }
      />

      {error ? (
        <ErrorState error={error} onRetry={() => void refetch()} />
      ) : isLoading ? (
        <Skeleton className="h-32 w-full" />
      ) : !channels?.length ? (
        <EmptyState icon={<Bell />} title="No alert channels" action={<Button variant="primary" onClick={() => setAdding(true)}><Plus /> Add channel</Button>}>
          Without a channel, outages are still recorded but nobody is notified.
        </EmptyState>
      ) : (
        <div className="overflow-hidden rounded-md border border-line bg-raised">
          {channels.map((c) => {
            const Icon = TYPE_ICON[c.type];
            return (
              <div key={c.id} className="flex flex-wrap items-center gap-3 border-b border-line px-4 py-3 last:border-b-0">
                <span className="flex size-7 items-center justify-center rounded border border-line text-muted [&_svg]:size-3.5">
                  <Icon />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 text-sm font-medium">
                    {c.name}
                    <span className="text-xs font-normal text-faint">{TYPE_LABEL[c.type]}</span>
                  </div>
                  <div className="truncate font-mono text-xs text-muted">{channelTarget(c)}</div>
                </div>
                <div className="flex items-center gap-1">
                  <Button size="sm" variant="ghost" onClick={() => test.mutate(c)} disabled={!c.enabled} loading={test.isPending && test.variables?.id === c.id}>
                    Send test
                  </Button>
                  <button onClick={() => remove.mutate(c)} className="rounded p-1.5 text-faint hover:bg-sunken hover:text-down" aria-label={`Delete ${c.name}`}>
                    <Trash2 className="size-3.5" />
                  </button>
                  <label className="ml-2 flex items-center gap-2 text-xs text-muted">
                    <Switch checked={c.enabled} onCheckedChange={() => toggle.mutate(c)} aria-label={`${c.enabled ? "Disable" : "Enable"} ${c.name}`} />
                  </label>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <h2 className="mb-3 mt-8 text-sm font-medium">Recent deliveries</h2>
      {!deliveries?.length ? (
        <p className="rounded-md border border-dashed border-line px-4 py-6 text-center text-sm text-muted">Nothing sent yet. Deliveries appear here as soon as an alert is queued.</p>
      ) : (
        <div className="overflow-x-auto rounded-md border border-line bg-raised">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-line text-left text-xs text-muted">
                <th className="py-2 pl-4 pr-3 font-normal">Event</th>
                <th className="px-3 py-2 font-normal">Channel</th>
                <th className="px-3 py-2 font-normal">Status</th>
                <th className="px-3 py-2 text-right font-normal">Attempts</th>
                <th className="py-2 pl-3 pr-4 text-right font-normal">Queued</th>
              </tr>
            </thead>
            <tbody>
              {deliveries.map((d) => (
                <tr key={d.id} className="border-b border-line last:border-b-0">
                  <td className="py-2 pl-4 pr-3">
                    <span className={cn("font-medium", d.eventType === "MONITOR_DOWN" && "text-down", d.eventType === "MONITOR_UP" && "text-up", d.eventType === "SSL_EXPIRING" && "text-warn")}>
                      {EVENT_LABEL[d.eventType]}
                    </span>
                    {d.monitorName && d.eventType !== "TEST" && <span className="ml-2 text-muted">{d.monitorName}</span>}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 text-muted">{d.channelName}</td>
                  <td className="px-3 py-2">
                    <span
                      title={d.lastError ?? undefined}
                      className={cn("text-xs", d.status === "SENT" ? "text-up" : d.status === "FAILED" ? "text-down" : "text-warn")}
                    >
                      {d.status === "SENT" ? "Sent" : d.status === "FAILED" ? "Failed, retrying" : d.status === "SENDING" ? "Sending" : "Queued"}
                    </span>
                  </td>
                  <td className="num px-3 py-2 text-right text-xs">{d.attempts}</td>
                  <td className="num whitespace-nowrap py-2 pl-3 pr-4 text-right text-xs text-muted">{timeAgo(d.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <AddChannelDialog open={adding} onOpenChange={setAdding} />
    </>
  );
}
