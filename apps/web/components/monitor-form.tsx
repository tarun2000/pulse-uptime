"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { CHECK_INTERVALS, createMonitorSchema, intervalLabel, type MonitorDTO } from "@pulse/shared";
import { ApiError, api } from "@/lib/api";
import { qk } from "@/lib/queries";
import { Button } from "./ui/button";
import { Field, Input, Select } from "./ui/input";
import { Segmented } from "./ui/misc";

interface Values {
  name: string;
  url: string;
  method: "GET" | "HEAD";
  intervalSeconds: string;
  timeoutMs: string;
  expectedStatus: string;
  keyword: string;
}

const fromMonitor = (m?: MonitorDTO): Values => ({
  name: m?.name ?? "",
  url: m?.url ?? "https://",
  method: m?.method ?? "GET",
  intervalSeconds: String(m?.intervalSeconds ?? 60),
  timeoutMs: String(m?.timeoutMs ?? 10_000),
  expectedStatus: m?.expectedStatus ?? "200-299",
  keyword: m?.keyword ?? "",
});

export function MonitorForm({ monitor }: { monitor?: MonitorDTO }) {
  const router = useRouter();
  const qc = useQueryClient();
  const [v, setV] = useState<Values>(() => fromMonitor(monitor));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const editing = !!monitor;

  const set = <K extends keyof Values>(k: K, value: Values[K]) => {
    setV((prev) => ({ ...prev, [k]: value }));
    if (errors[k]) setErrors((e) => ({ ...e, [k]: "" }));
  };

  const save = useMutation({
    mutationFn: (body: unknown) =>
      editing
        ? api<{ monitor: MonitorDTO }>(`/monitors/${monitor.id}`, { method: "PATCH", body })
        : api<{ monitor: MonitorDTO }>("/monitors", { method: "POST", body }),
    onSuccess: ({ monitor: saved }) => {
      qc.setQueryData(qk.monitor(saved.id), saved);
      void qc.invalidateQueries({ queryKey: qk.monitors });
      void qc.invalidateQueries({ queryKey: qk.overview });
      toast.success(editing ? "Monitor saved" : "Monitor created", { description: editing ? undefined : "The first check runs within a few seconds." });
      router.push(`/monitors/${saved.id}`);
    },
    onError: (err) => {
      if (err instanceof ApiError && Object.keys(err.fields).length) setErrors(err.fields);
      else toast.error("Couldn't save the monitor", { description: (err as Error).message });
    },
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    const parsed = createMonitorSchema.safeParse({ ...v, keyword: v.keyword || null });
    if (!parsed.success) {
      const next: Record<string, string> = {};
      for (const i of parsed.error.issues) next[String(i.path[0])] ??= i.message;
      setErrors(next);
      return;
    }
    save.mutate(parsed.data);
  }

  return (
    <form onSubmit={submit} noValidate className="max-w-xl space-y-6">
      <section className="space-y-4 rounded-md border border-line bg-raised p-4 sm:p-5">
        <Field label="Name" htmlFor="name" error={errors.name}>
          <Input id="name" value={v.name} onChange={(e) => set("name", e.target.value)} placeholder="Checkout API" aria-invalid={!!errors.name} autoFocus={!editing} />
        </Field>
        <div className="grid gap-4 sm:grid-cols-[1fr_96px]">
          <Field label="URL" htmlFor="url" error={errors.url} hint="Public http(s) URLs only. Private and internal addresses are blocked.">
            <Input id="url" mono value={v.url} onChange={(e) => set("url", e.target.value)} placeholder="https://api.example.com/health" aria-invalid={!!errors.url} inputMode="url" />
          </Field>
          <Field label="Method" htmlFor="method" error={errors.method}>
            <Select id="method" value={v.method} onChange={(e) => set("method", e.target.value as Values["method"])}>
              <option value="GET">GET</option>
              <option value="HEAD">HEAD</option>
            </Select>
          </Field>
        </div>
        <div className="space-y-1.5">
          <span className="block text-xs font-medium">Check every</span>
          <Segmented
            label="Check interval"
            value={v.intervalSeconds}
            onChange={(x) => set("intervalSeconds", x)}
            options={CHECK_INTERVALS.map((s) => ({ value: String(s), label: intervalLabel(s) }))}
          />
          {errors.intervalSeconds && <p className="text-xs text-down">{errors.intervalSeconds}</p>}
        </div>
      </section>

      <section className="space-y-4 rounded-md border border-line bg-raised p-4 sm:p-5">
        <div>
          <h2 className="text-sm font-medium">What counts as up</h2>
          <p className="mt-0.5 text-xs text-muted">A monitor is marked down after 2 failed checks in a row, and up again after 1 success.</p>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Expected status codes" htmlFor="expectedStatus" error={errors.expectedStatus} hint='Codes or ranges, e.g. "200-299, 301".'>
            <Input id="expectedStatus" mono value={v.expectedStatus} onChange={(e) => set("expectedStatus", e.target.value)} aria-invalid={!!errors.expectedStatus} />
          </Field>
          <Field label="Timeout (ms)" htmlFor="timeoutMs" error={errors.timeoutMs} hint="1,000 to 30,000. Must be shorter than the interval.">
            <Input id="timeoutMs" mono type="number" min={1000} max={30000} step={500} value={v.timeoutMs} onChange={(e) => set("timeoutMs", e.target.value)} aria-invalid={!!errors.timeoutMs} />
          </Field>
        </div>
        <Field label="Response must contain (optional)" htmlFor="keyword" error={errors.keyword} hint="Case-sensitive text that must appear in the body. Needs GET.">
          <Input id="keyword" value={v.keyword} onChange={(e) => set("keyword", e.target.value)} placeholder="All systems operational" aria-invalid={!!errors.keyword} />
        </Field>
      </section>

      <div className="flex items-center gap-2">
        <Button type="submit" variant="primary" loading={save.isPending}>
          {editing ? "Save changes" : "Create monitor"}
        </Button>
        <Button type="button" variant="ghost" onClick={() => router.back()}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
