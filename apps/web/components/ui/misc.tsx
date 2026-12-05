import type { ReactNode } from "react";
import type { MonitorStatus } from "@pulse/shared";
import { cn } from "@/lib/utils";

export function Skeleton({ className }: { className?: string }) {
  return (
    <div className={cn("relative overflow-hidden rounded-sm bg-sunken", className)}>
      <div className="absolute inset-0 -translate-x-full animate-shimmer bg-gradient-to-r from-transparent via-fg/[0.04] to-transparent" />
    </div>
  );
}

export function Kbd({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <kbd className={cn("inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-sm border border-line bg-sunken px-1 font-mono text-[10px] text-muted", className)}>
      {children}
    </kbd>
  );
}

const dotColor: Record<MonitorStatus, string> = {
  UP: "bg-up",
  DOWN: "bg-down",
  PENDING: "bg-warn",
  PAUSED: "bg-idle",
};

/** The status dot. Live (UP/DOWN) monitors pulse; paused/pending ones sit still. */
export function StatusDot({ status, size = "md", className }: { status: MonitorStatus; size?: "sm" | "md"; className?: string }) {
  const live = status === "UP" || status === "DOWN";
  const s = size === "sm" ? "size-1.5" : "size-2";
  return (
    <span className={cn("relative inline-flex shrink-0", s, className)} aria-hidden>
      {live && <span className={cn("absolute inline-flex h-full w-full animate-ping rounded-full opacity-60", dotColor[status])} />}
      <span className={cn("relative inline-flex rounded-full", s, dotColor[status])} />
    </span>
  );
}

export const statusLabel: Record<MonitorStatus, string> = { UP: "Up", DOWN: "Down", PENDING: "Pending", PAUSED: "Paused" };

export function StatusText({ status, className }: { status: MonitorStatus; className?: string }) {
  const color = { UP: "text-up", DOWN: "text-down", PENDING: "text-warn", PAUSED: "text-muted" }[status];
  return <span className={cn("font-medium", color, className)}>{statusLabel[status]}</span>;
}

export function EmptyState({ icon, title, children, action }: { icon?: ReactNode; title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-start gap-3 rounded-md border border-dashed border-line px-6 py-10 sm:items-center sm:text-center">
      {icon && <div className="text-faint [&_svg]:size-5">{icon}</div>}
      <div className="space-y-1">
        <p className="text-base font-medium">{title}</p>
        {children && <div className="max-w-md text-sm text-muted">{children}</div>}
      </div>
      {action}
    </div>
  );
}

export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  return (
    <div role="alert" className="flex items-center justify-between gap-4 rounded-md border border-down/30 bg-down/5 px-4 py-3 text-sm">
      <span>
        <span className="font-medium text-down">Couldn&apos;t load this.</span>{" "}
        <span className="text-muted">{error instanceof Error ? error.message : "Unknown error"}</span>
      </span>
      {onRetry && (
        <button onClick={onRetry} className="text-xs font-medium text-fg underline-offset-2 hover:underline">
          Retry
        </button>
      )}
    </div>
  );
}

export function Segmented<T extends string>({ value, onChange, options, label }: { value: T; onChange: (v: T) => void; options: Array<{ value: T; label: string }>; label: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex rounded border border-line bg-sunken p-0.5">
      {options.map((o) => (
        <button
          key={o.value}
          role="radio"
          aria-checked={value === o.value}
          onClick={() => onChange(o.value)}
          className={cn(
            "h-6 rounded-sm px-2.5 font-mono text-xs transition-colors",
            value === o.value ? "bg-raised text-fg shadow-[0_0_0_1px_rgb(var(--line))]" : "text-muted hover:text-fg",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function PageHeader({ title, description, actions }: { title: string; description?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-3 pb-5">
      <div className="min-w-0 space-y-1">
        <h1 className="text-lg font-semibold tracking-[-0.01em]">{title}</h1>
        {description && <div className="text-sm text-muted">{description}</div>}
      </div>
      {actions && <div className="flex items-center gap-2">{actions}</div>}
    </div>
  );
}
