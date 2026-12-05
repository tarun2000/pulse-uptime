import { describe, expect, it } from "vitest";
import { formatDuration, formatMs, formatUptime, uptimePct } from "../src/format";

describe("format", () => {
  it("never rounds a real outage up to 100%", () => {
    expect(formatUptime(99.9999)).toBe("99.99%");
    expect(formatUptime(100)).toBe("100%");
    expect(formatUptime(null)).toBe("—");
  });
  it("formats durations", () => {
    expect(formatDuration(42)).toBe("42s");
    expect(formatDuration(125)).toBe("2m 5s");
    expect(formatDuration(3 * 3600 + 120)).toBe("3h 2m");
    expect(formatDuration(26 * 3600)).toBe("1d 2h");
  });
  it("formats ms", () => {
    expect(formatMs(123.4)).toBe("123ms");
    expect(formatMs(1534)).toBe("1.53s");
  });
  it("computes uptime pct", () => {
    expect(uptimePct(0, 0)).toBeNull();
    expect(uptimePct(99, 100)).toBe(99);
  });
});
