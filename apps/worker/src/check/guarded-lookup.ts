import dns, { type LookupAddress, type LookupOptions } from "node:dns";
import { isPrivateIp } from "@pulse/shared";

export class SsrfBlockedError extends Error {
  code = "SSRF_BLOCKED";
  constructor(host: string, address: string) {
    super(`Blocked: ${host} resolves to a private address (${address})`);
  }
}

type LookupCallback = (err: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void;

/**
 * A drop-in replacement for dns.lookup that refuses private/internal addresses.
 *
 * It's passed to the socket's `connect` options, so the IP we validate is *exactly* the IP we
 * connect to. Validating the hostname in the API and then letting the HTTP client resolve it
 * again would be vulnerable to DNS rebinding (first answer public, second answer 127.0.0.1).
 */
export function guardedLookup(allowedHosts: string[]) {
  const allowed = new Set(allowedHosts.map((h) => h.toLowerCase()));
  return (hostname: string, options: LookupOptions, callback: LookupCallback) => {
    dns.lookup(hostname, { ...options, all: true }, (err, addresses) => {
      if (err) return callback(err, "");
      const list = addresses as LookupAddress[];
      if (!allowed.has(hostname.toLowerCase())) {
        const bad = list.find((a) => isPrivateIp(a.address));
        if (bad) return callback(new SsrfBlockedError(hostname, bad.address), "");
      }
      if (list.length === 0) return callback(Object.assign(new Error(`No addresses for ${hostname}`), { code: "ENOTFOUND" }), "");
      if (options.all) return callback(null, list);
      return callback(null, list[0]!.address, list[0]!.family);
    });
  };
}
