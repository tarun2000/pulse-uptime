import { describe, expect, it } from "vitest";
import { createMonitorSchema, updateMonitorSchema } from "../src/schemas";

describe("monitor schemas", () => {
  it("fills defaults on create", () => {
    expect(createMonitorSchema.parse({ name: "x", url: "https://a.dev" })).toEqual({
      name: "x",
      url: "https://a.dev",
      method: "GET",
      intervalSeconds: 60,
      timeoutMs: 10_000,
      expectedStatus: "200-299",
      keyword: null,
    });
  });

  it("never invents values on update: a rename touches only the name", () => {
    expect(updateMonitorSchema.parse({ name: "renamed" })).toEqual({ name: "renamed" });
  });

  it("still validates and refines partial updates", () => {
    expect(updateMonitorSchema.safeParse({ method: "HEAD", keyword: "ok" }).success).toBe(false);
    expect(updateMonitorSchema.safeParse({ intervalSeconds: 30, timeoutMs: 30_000 }).success).toBe(false);
    expect(updateMonitorSchema.safeParse({ expectedStatus: "abc" }).success).toBe(false);
    expect(updateMonitorSchema.parse({ keyword: "" })).toEqual({ keyword: null });
  });
});
