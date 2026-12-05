import { describe, expect, it } from "vitest";
import { isValidStatusSpec, matchesStatus, parseStatusSpec } from "../src/status-codes";

describe("status code specs", () => {
  it("parses single codes and ranges", () => {
    expect(parseStatusSpec("200-299, 301,302")).toEqual([
      { from: 200, to: 299 },
      { from: 301, to: 301 },
      { from: 302, to: 302 },
    ]);
  });
  it("matches codes", () => {
    expect(matchesStatus("200-299", 204)).toBe(true);
    expect(matchesStatus("200-299", 301)).toBe(false);
    expect(matchesStatus("200,404", 404)).toBe(true);
  });
  it("rejects invalid specs", () => {
    for (const bad of ["", "abc", "99", "600", "300-200", "200-", "2000"]) {
      expect(isValidStatusSpec(bad), bad).toBe(false);
    }
  });
});
