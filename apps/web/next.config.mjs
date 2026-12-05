import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "../..");

// Where the Next.js server reaches the API. The browser never talks to it directly for REST:
// it calls /api/* on this origin and Next proxies it, so session cookies are first-party
// (this matters when the web app and the API live on different domains, e.g. Vercel + Railway).
const apiOrigin = (process.env.API_INTERNAL_URL ?? "http://localhost:4000").replace(/\/$/, "");

/** @type {import('next').NextConfig} */
const nextConfig = {
  // Self-hosted Docker image uses the standalone server; Vercel builds its own output.
  ...(process.env.VERCEL ? {} : { output: "standalone", outputFileTracingRoot: root }),
  transpilePackages: ["@pulse/shared"],
  eslint: { ignoreDuringBuilds: true }, // linted from the repo root
  poweredByHeader: false,
  reactStrictMode: true,
  async rewrites() {
    return [{ source: "/api/:path*", destination: `${apiOrigin}/:path*` }];
  },
};
export default nextConfig;
