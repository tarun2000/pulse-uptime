/**
 * Expected status codes are stored as a compact spec string, e.g. "200-299" or "200,201,301-302".
 * Keeping it a string makes the API/UI simple while still letting the checker match ranges.
 */
export interface StatusRange {
  from: number;
  to: number;
}

const PART = /^(\d{3})(?:-(\d{3}))?$/;

export function parseStatusSpec(spec: string): StatusRange[] {
  const parts = spec
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length === 0) throw new Error("At least one status code is required");
  if (parts.length > 20) throw new Error("Too many status code entries");
  return parts.map((part) => {
    const m = PART.exec(part);
    if (!m) throw new Error(`Invalid status code entry "${part}"`);
    const from = Number(m[1]);
    const to = m[2] ? Number(m[2]) : from;
    if (from < 100 || to > 599 || from > to) throw new Error(`Invalid status code range "${part}"`);
    return { from, to };
  });
}

export function isValidStatusSpec(spec: string): boolean {
  try {
    parseStatusSpec(spec);
    return true;
  } catch {
    return false;
  }
}

export function matchesStatus(spec: string | StatusRange[], code: number): boolean {
  const ranges = typeof spec === "string" ? parseStatusSpec(spec) : spec;
  return ranges.some((r) => code >= r.from && code <= r.to);
}
