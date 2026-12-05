import { cn } from "@/lib/utils";

/**
 * The heartbeat strip: one tick per recent check, newest on the right.
 * Height encodes latency relative to this monitor's own range; red ticks are failed checks.
 */
export function Heartbeat({ values, slots = 30, className, animateLast }: { values: Array<number | null>; slots?: number; className?: string; animateLast?: boolean }) {
  const data = values.slice(-slots);
  const padded: Array<number | null | undefined> = [...Array<undefined>(Math.max(0, slots - data.length)).fill(undefined), ...data];
  // Scale against twice the median, not the max: one slow outlier shouldn't flatten every other tick.
  const nums = data.filter((v): v is number => v !== null).sort((a, b) => a - b);
  const median = nums.length ? nums[Math.floor(nums.length / 2)]! : 1;
  const scale = Math.max(median * 2, 1);
  return (
    <div className={cn("flex h-5 items-end gap-[2px]", className)} aria-hidden>
      {padded.map((v, i) => {
        const last = i === padded.length - 1;
        if (v === undefined) return <span key={i} className="h-1 w-[3px] rounded-[1px] bg-line" />;
        if (v === null) return <span key={i} className={cn("h-full w-[3px] rounded-[1px] bg-down", last && animateLast && "origin-bottom animate-tick-in")} />;
        const h = 0.2 + 0.8 * Math.min(v / scale, 1);
        return (
          <span
            key={i}
            style={{ height: `${Math.round(h * 100)}%` }}
            className={cn("w-[3px] rounded-[1px] bg-up/80", last && animateLast && "origin-bottom animate-tick-in")}
          />
        );
      })}
    </div>
  );
}
