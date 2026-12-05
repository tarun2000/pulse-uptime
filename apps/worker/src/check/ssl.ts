import tls from "node:tls";
import { guardedLookup } from "./guarded-lookup";

export interface CertInfo {
  validTo: Date;
  issuer: string | null;
}

/**
 * Fetch the TLS certificate for host:port. We connect with rejectUnauthorized=false on purpose:
 * we want to *read* an expired/invalid cert to report on it (the HTTP check itself still
 * fails on invalid certs).
 */
export function fetchCertificate(host: string, port: number, timeoutMs: number, allowedHosts: string[] = []): Promise<CertInfo> {
  return new Promise((resolve, reject) => {
    const socket = tls.connect({
      host,
      port,
      servername: host,
      rejectUnauthorized: false,
      timeout: timeoutMs,
      lookup: guardedLookup(allowedHosts) as unknown as typeof import("node:dns").lookup,
    });
    const done = (fn: () => void) => {
      socket.destroy();
      fn();
    };
    socket.once("secureConnect", () => {
      const cert = socket.getPeerCertificate();
      if (!cert || !cert.valid_to) return done(() => reject(new Error("No certificate presented")));
      const issuer = cert.issuer?.O ?? cert.issuer?.CN ?? null;
      done(() => resolve({ validTo: new Date(cert.valid_to), issuer: Array.isArray(issuer) ? issuer[0] ?? null : issuer }));
    });
    socket.once("timeout", () => done(() => reject(new Error("TLS handshake timed out"))));
    socket.once("error", (err) => done(() => reject(err)));
  });
}
