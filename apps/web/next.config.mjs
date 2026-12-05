import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "../..");

/** @type {import('next').NextConfig} */
const nextConfig = {
  output: "standalone",
  outputFileTracingRoot: root,
  transpilePackages: ["@pulse/shared"],
  eslint: { ignoreDuringBuilds: true }, // linted from the repo root
  poweredByHeader: false,
  reactStrictMode: true,
};
export default nextConfig;
