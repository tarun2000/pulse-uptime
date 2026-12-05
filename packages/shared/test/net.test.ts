import { describe, expect, it } from "vitest";
import { isIP, isPrivateIp, validateMonitorUrl } from "../src/net";

describe("isPrivateIp", () => {
  it.each([
    "127.0.0.1",
    "10.1.2.3",
    "172.16.0.1",
    "172.31.255.255",
    "192.168.1.1",
    "169.254.169.254",
    "100.64.0.1",
    "0.0.0.0",
    "224.0.0.1",
    "::1",
    "::",
    "fc00::1",
    "fd12:3456::1",
    "fe80::1",
    "::ffff:127.0.0.1",
    "::ffff:7f00:1",
    "::ffff:10.0.0.1",
    "64:ff9b::10.0.0.1",
    "not-an-ip",
  ])("blocks %s", (ip) => expect(isPrivateIp(ip)).toBe(true));

  it.each(["8.8.8.8", "1.1.1.1", "172.32.0.1", "2606:4700:4700::1111", "::ffff:8.8.8.8"])(
    "allows %s",
    (ip) => expect(isPrivateIp(ip)).toBe(false),
  );

  it("detects ip versions", () => {
    expect(isIP("1.2.3.4")).toBe(4);
    expect(isIP("2001:db8::1")).toBe(6);
    expect(isIP("example.com")).toBe(0);
  });
});

describe("validateMonitorUrl", () => {
  it("accepts public URLs", () => {
    expect(validateMonitorUrl("https://example.com/health")).toBeNull();
    expect(validateMonitorUrl("http://8.8.8.8")).toBeNull();
  });
  it.each([
    ["ftp://example.com", "Only http"],
    ["http://localhost:3000", "Internal"],
    ["http://127.0.0.1", "Private"],
    ["http://[::1]/", "Private"],
    ["http://169.254.169.254/latest/meta-data", "Private"],
    ["http://user:pass@example.com", "Credentials"],
    ["http://intranet", "public domain"],
    ["http://db.internal", "Internal"],
    ["nope", "valid URL"],
  ])("rejects %s", (url, msg) => {
    expect(validateMonitorUrl(url)).toContain(msg);
  });
  it("honours the allowlist (used for the local flaky server)", () => {
    expect(validateMonitorUrl("http://flaky:8080/health", ["flaky"])).toBeNull();
  });
});
