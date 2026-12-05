/**
 * SSRF helpers. Pure functions (no Node imports) so they can be unit-tested and shared.
 *
 * The real protection lives in the worker: it resolves DNS *at connect time* and rejects
 * private addresses there (which also defeats DNS-rebinding). This module only answers
 * "is this IP address one we must never connect to?".
 */

function parseIPv4(ip: string): number[] | null {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  const out: number[] = [];
  for (const p of parts) {
    if (!/^\d{1,3}$/.test(p)) return null;
    const n = Number(p);
    if (n > 255) return null;
    out.push(n);
  }
  return out;
}

/** Expand an IPv6 string into 8 16-bit groups. Supports "::" and an embedded IPv4 tail. */
function parseIPv6(input: string): number[] | null {
  let ip = input.toLowerCase();
  const zone = ip.indexOf("%");
  if (zone !== -1) ip = ip.slice(0, zone);
  if (ip.startsWith("[") && ip.endsWith("]")) ip = ip.slice(1, -1);

  let tail: number[] = [];
  const lastColon = ip.lastIndexOf(":");
  const maybeV4 = ip.slice(lastColon + 1);
  if (maybeV4.includes(".")) {
    const v4 = parseIPv4(maybeV4);
    if (!v4) return null;
    tail = [(v4[0]! << 8) | v4[1]!, (v4[2]! << 8) | v4[3]!];
    ip = ip.slice(0, lastColon + 1) + "0"; // placeholder group, replaced below
  }

  const halves = ip.split("::");
  if (halves.length > 2) return null;
  const parseGroups = (s: string) => (s === "" ? [] : s.split(":"));
  const head = parseGroups(halves[0]!);
  const rest = halves.length === 2 ? parseGroups(halves[1]!) : [];
  const groupsNeeded = 8;
  const toNums = (gs: string[]) =>
    gs.map((g) => (/^[0-9a-f]{1,4}$/.test(g) ? parseInt(g, 16) : NaN));
  let headN = toNums(head);
  let restN = toNums(rest);
  if ([...headN, ...restN].some((n) => Number.isNaN(n))) return null;

  if (tail.length) {
    // Drop the placeholder group and append the two IPv4-derived groups.
    if (restN.length) restN = [...restN.slice(0, -1), ...tail];
    else headN = [...headN.slice(0, -1), ...tail];
  }

  if (halves.length === 1) {
    return headN.length === groupsNeeded ? headN : null;
  }
  const zeros = groupsNeeded - headN.length - restN.length;
  if (zeros < 1) return null;
  return [...headN, ...new Array<number>(zeros).fill(0), ...restN];
}

function isPrivateIPv4(o: number[]): boolean {
  const [a, b, c] = o as [number, number, number, number];
  return (
    a === 0 || // "this" network
    a === 10 || // RFC1918
    a === 127 || // loopback
    (a === 100 && b >= 64 && b <= 127) || // CGNAT
    (a === 169 && b === 254) || // link-local, incl. cloud metadata 169.254.169.254
    (a === 172 && b >= 16 && b <= 31) || // RFC1918
    (a === 192 && b === 0 && c === 0) || // IETF protocol assignments
    (a === 192 && b === 0 && c === 2) || // TEST-NET-1
    (a === 192 && b === 168) || // RFC1918
    (a === 198 && (b === 18 || b === 19)) || // benchmarking
    (a === 198 && b === 51 && c === 100) || // TEST-NET-2
    (a === 203 && b === 0 && c === 113) || // TEST-NET-3
    a >= 224 // multicast + reserved + broadcast
  );
}

export function isIP(ip: string): 0 | 4 | 6 {
  if (parseIPv4(ip)) return 4;
  if (ip.includes(":") && parseIPv6(ip)) return 6;
  return 0;
}

/** True if the address is loopback, private, link-local, reserved, or otherwise not public. */
export function isPrivateIp(ip: string): boolean {
  const v4 = parseIPv4(ip);
  if (v4) return isPrivateIPv4(v4);

  const g = parseIPv6(ip);
  if (!g) return true; // unparseable: fail closed

  const allZeroPrefix = g.slice(0, 5).every((x) => x === 0);
  // IPv4-mapped (::ffff:a.b.c.d) and IPv4-compatible (::a.b.c.d) addresses
  if (allZeroPrefix && (g[5] === 0xffff || g[5] === 0)) {
    if (g[5] === 0 && g[6] === 0 && (g[7] === 0 || g[7] === 1)) return true; // :: and ::1
    const v4b = [g[6]! >> 8, g[6]! & 0xff, g[7]! >> 8, g[7]! & 0xff];
    return isPrivateIPv4(v4b);
  }
  const first = g[0]!;
  if ((first & 0xfe00) === 0xfc00) return true; // fc00::/7 unique local
  if ((first & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
  if ((first & 0xff00) === 0xff00) return true; // multicast
  if (first === 0x2001 && g[1] === 0x0db8) return true; // documentation
  if (first === 0x0064 && g[1] === 0xff9b) {
    // NAT64: check the embedded IPv4
    return isPrivateIPv4([g[6]! >> 8, g[6]! & 0xff, g[7]! >> 8, g[7]! & 0xff]);
  }
  return false;
}

const BLOCKED_HOSTNAMES = new Set(["localhost", "metadata.google.internal", "metadata"]);

/**
 * Cheap, synchronous URL validation used by the API before saving a monitor.
 * Returns an error message, or null if the URL is acceptable at this stage.
 * (DNS-based checks happen again at request time in the worker.)
 */
export function validateMonitorUrl(raw: string, allowedHosts: string[] = []): string | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return "Must be a valid URL";
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return "Only http and https URLs are allowed";
  if (url.username || url.password) return "Credentials in URLs are not allowed";
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (allowedHosts.includes(host)) return null;
  if (BLOCKED_HOSTNAMES.has(host) || host.endsWith(".localhost") || host.endsWith(".internal") || host.endsWith(".local")) {
    return "Internal hostnames are not allowed";
  }
  if (isIP(host) && isPrivateIp(host)) return "Private or reserved IP addresses are not allowed";
  if (!isIP(host) && !host.includes(".")) return "Hostname must be a public domain";
  return null;
}
