"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowUpRight, Globe, Pencil, Plus, Trash2 } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { statusPageSchema, type StatusPageDTO } from "@pulse/shared";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Field, Input, Textarea } from "@/components/ui/input";
import { EmptyState, ErrorState, PageHeader, Skeleton, StatusDot } from "@/components/ui/misc";
import { ApiError, api } from "@/lib/api";
import { qk, useMonitors, useStatusPages } from "@/lib/queries";
import { cn } from "@/lib/utils";

const slugify = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);

function PageDialog({ page, open, onOpenChange }: { page: StatusPageDTO | null; open: boolean; onOpenChange: (v: boolean) => void }) {
  const qc = useQueryClient();
  const { data: monitors } = useMonitors();
  const [title, setTitle] = useState("");
  const [slug, setSlug] = useState("");
  const [slugTouched, setSlugTouched] = useState(false);
  const [description, setDescription] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [errors, setErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!open) return;
    setTitle(page?.title ?? "");
    setSlug(page?.slug ?? "");
    setSlugTouched(!!page);
    setDescription(page?.description ?? "");
    setSelected(page?.monitorIds ?? []);
    setErrors({});
  }, [open, page]);

  const save = useMutation({
    mutationFn: (body: unknown) => (page ? api(`/status-pages/${page.id}`, { method: "PUT", body }) : api("/status-pages", { method: "POST", body })),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: qk.statusPages });
      toast.success(page ? "Status page saved" : "Status page published", { description: `Live at /status/${slug}` });
      onOpenChange(false);
    },
    onError: (err) => {
      if (err instanceof ApiError) setErrors({ ...err.fields, _: err.message });
    },
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    const parsed = statusPageSchema.safeParse({ title, slug, description, monitorIds: selected });
    if (!parsed.success) {
      setErrors(Object.fromEntries(parsed.error.issues.map((i) => [String(i.path[0]), i.message])));
      return;
    }
    save.mutate(parsed.data);
  }

  const toggle = (id: string) => setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title={page ? "Edit status page" : "New status page"} description="Anyone with the link can see it. Monitor URLs are never shown." className="max-w-lg">
        <form onSubmit={submit} className="space-y-4" noValidate>
          <Field label="Title" htmlFor="title" error={errors.title}>
            <Input
              id="title"
              value={title}
              onChange={(e) => {
                setTitle(e.target.value);
                if (!slugTouched) setSlug(slugify(e.target.value));
              }}
              placeholder="Acme status"
              autoFocus
            />
          </Field>
          <Field label="Address" htmlFor="slug" error={errors.slug}>
            <div className="flex items-center rounded border border-line bg-sunken focus-within:border-accent">
              <span className="pl-2.5 font-mono text-xs text-faint">/status/</span>
              <Input
                id="slug"
                mono
                value={slug}
                onChange={(e) => {
                  setSlugTouched(true);
                  setSlug(e.target.value.toLowerCase());
                }}
                className="border-0 bg-transparent pl-0.5 focus:ring-0"
                aria-invalid={!!errors.slug}
              />
            </div>
          </Field>
          <Field label="Description (optional)" htmlFor="desc" error={errors.description}>
            <Textarea id="desc" value={description} onChange={(e) => setDescription(e.target.value)} rows={2} placeholder="Current status of Acme's public services." />
          </Field>
          <div className="space-y-1.5">
            <span className="block text-xs font-medium">Monitors shown</span>
            <div className="max-h-48 overflow-y-auto rounded border border-line">
              {!monitors?.length ? (
                <p className="px-3 py-4 text-center text-xs text-muted">Create a monitor first.</p>
              ) : (
                monitors.map((m) => (
                  <label key={m.id} className="flex h-8 cursor-pointer items-center gap-2.5 border-b border-line px-3 text-sm last:border-b-0 hover:bg-sunken">
                    <input type="checkbox" checked={selected.includes(m.id)} onChange={() => toggle(m.id)} className="size-3.5 accent-[rgb(var(--accent))]" />
                    <StatusDot status={m.status} size="sm" />
                    <span className="truncate">{m.name}</span>
                  </label>
                ))
              )}
            </div>
            <p className="text-xs text-muted">{selected.length} selected. They appear in the order you pick them.</p>
          </div>
          {errors._ && !errors.slug && <p className="text-xs text-down">{errors._}</p>}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" loading={save.isPending}>
              {page ? "Save changes" : "Publish page"}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export default function StatusPagesPage() {
  const qc = useQueryClient();
  const { data, isLoading, error, refetch } = useStatusPages();
  const { data: monitors } = useMonitors();
  const [editing, setEditing] = useState<StatusPageDTO | null>(null);
  const [open, setOpen] = useState(false);
  const [confirm, setConfirm] = useState<StatusPageDTO | null>(null);

  const remove = useMutation({
    mutationFn: (p: StatusPageDTO) => api(`/status-pages/${p.id}`, { method: "DELETE" }),
    onSuccess: (_d, p) => {
      void qc.invalidateQueries({ queryKey: qk.statusPages });
      toast(`Deleted /status/${p.slug}`);
    },
  });

  const openEditor = (p: StatusPageDTO | null) => {
    setEditing(p);
    setOpen(true);
  };

  return (
    <>
      <PageHeader
        title="Status pages"
        description="Public pages that show your users what's up, with 90 days of history."
        actions={
          <Button variant="primary" onClick={() => openEditor(null)}>
            <Plus /> New status page
          </Button>
        }
      />
      {error ? (
        <ErrorState error={error} onRetry={() => void refetch()} />
      ) : isLoading ? (
        <Skeleton className="h-24 w-full" />
      ) : !data?.length ? (
        <EmptyState icon={<Globe />} title="No status pages" action={<Button variant="primary" onClick={() => openEditor(null)}><Plus /> New status page</Button>}>
          Pick the monitors your users care about and share one link. No sign-in needed to view it.
        </EmptyState>
      ) : (
        <div className="overflow-hidden rounded-md border border-line bg-raised">
          {data.map((p) => {
            const ms = p.monitorIds.map((id) => monitors?.find((m) => m.id === id)).filter(Boolean);
            const down = ms.filter((m) => m!.status === "DOWN").length;
            return (
              <div key={p.id} className="flex flex-wrap items-center gap-3 border-b border-line px-4 py-3 last:border-b-0">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 font-medium">
                    {p.title}
                    <span className={cn("text-xs font-normal", down ? "text-down" : "text-up")}>{down ? `${down} down` : "All up"}</span>
                  </div>
                  <a href={`/status/${p.slug}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 font-mono text-xs text-muted hover:text-fg">
                    /status/{p.slug}
                    <ArrowUpRight className="size-3" />
                  </a>
                </div>
                <span className="num text-xs text-muted">{p.monitorIds.length} monitors</span>
                <Button size="sm" variant="ghost" onClick={() => openEditor(p)}>
                  <Pencil /> Edit
                </Button>
                <button onClick={() => setConfirm(p)} className="rounded p-1.5 text-faint hover:bg-sunken hover:text-down" aria-label={`Delete ${p.title}`}>
                  <Trash2 className="size-3.5" />
                </button>
              </div>
            );
          })}
        </div>
      )}
      <PageDialog page={editing} open={open} onOpenChange={setOpen} />
      <Dialog open={!!confirm} onOpenChange={(v) => !v && setConfirm(null)}>
        <DialogContent title={`Delete /status/${confirm?.slug}?`} description="The public link stops working immediately. Your monitors aren't affected.">
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setConfirm(null)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              onClick={() => {
                if (confirm) remove.mutate(confirm);
                setConfirm(null);
              }}
            >
              Delete page
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
