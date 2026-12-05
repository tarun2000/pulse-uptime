// All-in-one entrypoint for single-container hosts (e.g. Render's free web service, which
// allows exactly one always-on service). Runs, in one container:
//
//   api     on $PORT (public)         Fastify + Socket.IO
//   worker  (no port)                 scheduler, checks, alerts, maintenance
//   flaky   on 127.0.0.1:8090         the demo server, reached publicly through the API's
//                                     /demo-target/* proxy
//
// Each child is restarted with backoff if it crashes; SIGTERM is forwarded for a clean shutdown.
// In a real deployment these are separate services (see docker-compose.yml).

import { spawn } from "node:child_process";

const FLAKY_PORT = 8090;
const publicUrl = (process.env.APP_PUBLIC_API_URL || process.env.RENDER_EXTERNAL_URL || "").replace(/\/$/, "");

// The seeded demo monitor checks the flaky server through the API's public URL, exactly as a
// customer's monitor would check any website.
const shared = {
  ...process.env,
  FLAKY_URL: process.env.FLAKY_URL || (publicUrl ? `${publicUrl}/demo-target/health` : ""),
};

// Free poolers cap connections (Supabase's session pooler: 15 for the whole project). During a
// deploy the old and new containers overlap, so each process gets a small Prisma pool:
// 2 containers x (api 3 + worker 3) + 1 for migrations = 13.
function withConnectionLimit(url, n) {
  if (!url || /[?&]connection_limit=/.test(url)) return url;
  return `${url}${url.includes("?") ? "&" : "?"}connection_limit=${n}&pool_timeout=20`;
}

const children = {
  api: {
    args: ["--enable-source-maps", "--max-old-space-size=160", "apps/api/dist/index.js"],
    env: { ...shared, DATABASE_URL: withConnectionLimit(shared.DATABASE_URL, 3), FLAKY_PROXY_TARGET: `http://127.0.0.1:${FLAKY_PORT}` },
  },
  worker: {
    args: ["--enable-source-maps", "--max-old-space-size=160", "apps/worker/dist/index.js"],
    env: { ...shared, DATABASE_URL: withConnectionLimit(shared.DATABASE_URL, 3), CHECK_CONCURRENCY: process.env.CHECK_CONCURRENCY || "20" },
  },
  flaky: {
    args: ["--max-old-space-size=48", "apps/flaky/server.mjs"],
    env: { ...process.env, PORT: String(FLAKY_PORT), FORCE_TTL_S: process.env.FORCE_TTL_S || "180" },
  },
};

const running = new Map();
let stopping = false;
const log = (msg) => console.log(`[all-in-one] ${new Date().toISOString()} ${msg}`);

function start(name, attempt = 0) {
  const { args, env } = children[name];
  const child = spawn(process.execPath, args, { cwd: "/repo", env, stdio: "inherit" });
  running.set(name, child);
  const startedAt = Date.now();
  child.on("exit", (code, signal) => {
    running.delete(name);
    if (stopping) {
      if (running.size === 0) process.exit(0);
      return;
    }
    // Reset the backoff if it ran for a while; otherwise back off up to 30s.
    const next = Date.now() - startedAt > 60_000 ? 0 : attempt + 1;
    const delay = Math.min(30_000, 1000 * 2 ** next);
    log(`${name} exited (code ${code}, signal ${signal}); restarting in ${delay}ms`);
    setTimeout(() => start(name, next), delay);
  });
}

// Start the worker only once the API answers: the demo monitor is checked through the API's
// public URL, so checking earlier would record a spurious "connection refused" on every deploy.
async function waitForApi(timeoutMs = 90_000) {
  const url = `http://127.0.0.1:${process.env.PORT || 4000}/health`;
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline && !stopping) {
    if (await fetch(url).then((r) => r.ok).catch(() => false)) return true;
    await new Promise((r) => setTimeout(r, 1000));
  }
  return false;
}

start("flaky");
start("api");
waitForApi().then((ready) => {
  if (stopping) return;
  if (!ready) log("api not healthy after 90s; starting the worker anyway");
  start("worker");
  log(`api, worker and flaky running${publicUrl ? `; public URL ${publicUrl}` : ""}`);
});

// Free hosts put services to sleep without inbound traffic. The demo monitor's checks already
// arrive through the public URL every 30s; this is a backstop in case that monitor is paused.
if (publicUrl && process.env.KEEPALIVE !== "false") {
  setInterval(() => {
    fetch(`${publicUrl}/health`).catch(() => undefined);
  }, 10 * 60_000).unref();
}

for (const sig of ["SIGTERM", "SIGINT"]) {
  process.on(sig, () => {
    if (stopping) return;
    stopping = true;
    log(`received ${sig}, stopping children`);
    for (const child of running.values()) child.kill("SIGTERM");
    setTimeout(() => process.exit(0), 25_000).unref();
  });
}
