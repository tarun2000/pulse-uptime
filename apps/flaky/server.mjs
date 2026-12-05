// A deliberately unreliable HTTP server for demoing Pulse.
// It alternates between healthy and broken phases so you can watch incidents open/close.
//
//   GET  /health        200 "ok" when up; 503, a hang, or a dropped connection when down
//   GET  /              same as /health
//   GET  /_control      current mode + phase info (JSON)
//   POST /_control/down force DOWN until /_control/auto
//   POST /_control/up   force UP until /_control/auto
//   POST /_control/auto return to random cycling
//
// Env: PORT (8080), UP_MIN_S (90), UP_MAX_S (240), DOWN_MIN_S (60), DOWN_MAX_S (150),
//      FORCE_TTL_S (0 = forced modes last until /auto; on the public demo they expire so
//      one visitor can't leave it broken).

import http from "node:http";

const PORT = Number(process.env.PORT ?? 8080);
const cfg = {
  upMin: Number(process.env.UP_MIN_S ?? 90),
  upMax: Number(process.env.UP_MAX_S ?? 240),
  downMin: Number(process.env.DOWN_MIN_S ?? 60),
  downMax: Number(process.env.DOWN_MAX_S ?? 150),
  forceTtl: Number(process.env.FORCE_TTL_S ?? 0),
};

let mode = "auto"; // auto | forced-up | forced-down
let healthy = true;
let phaseEndsAt = Date.now();
let failureKind = "503";
let forcedUntil = 0; // epoch ms; 0 = no expiry

const rand = (min, max) => min + Math.random() * (max - min);
const log = (msg) => console.log(`[flaky] ${new Date().toISOString()} ${msg}`);

function nextPhase() {
  healthy = !healthy;
  const secs = healthy ? rand(cfg.upMin, cfg.upMax) : rand(cfg.downMin, cfg.downMax);
  phaseEndsAt = Date.now() + secs * 1000;
  failureKind = ["503", "500", "hang", "reset"][Math.floor(Math.random() * 4)];
  log(healthy ? `UP for ${Math.round(secs)}s` : `DOWN (${failureKind}) for ${Math.round(secs)}s`);
}

setInterval(() => {
  if (mode !== "auto" && forcedUntil && Date.now() >= forcedUntil) {
    mode = "auto";
    forcedUntil = 0;
    healthy = false; // so nextPhase() starts a fresh healthy phase, as the landing page promises
    nextPhase();
    log("control: forced mode expired, back to auto");
  }
  if (mode === "auto" && Date.now() >= phaseEndsAt) nextPhase();
}, 1000);
healthy = false; // so the first nextPhase() starts healthy
nextPhase();

const isUp = () => (mode === "forced-up" ? true : mode === "forced-down" ? false : healthy);

const server = http.createServer((req, res) => {
  const url = new URL(req.url ?? "/", "http://x");

  if (url.pathname.startsWith("/_control")) {
    // The Pulse landing page has a "break the demo server" button, so allow cross-origin calls.
    const cors = { "access-control-allow-origin": "*", "access-control-allow-methods": "GET, POST, OPTIONS" };
    if (req.method === "OPTIONS") {
      res.writeHead(204, cors);
      res.end();
      return;
    }
    if (req.method === "POST") {
      const action = url.pathname.split("/")[2];
      if (action === "down") mode = "forced-down";
      else if (action === "up") mode = "forced-up";
      else if (action === "auto") mode = "auto";
      forcedUntil = mode !== "auto" && cfg.forceTtl > 0 ? Date.now() + cfg.forceTtl * 1000 : 0;
      log(`control: mode=${mode}`);
    }
    res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store", ...cors });
    res.end(
      JSON.stringify({
        mode,
        up: isUp(),
        failureKind,
        phaseEndsAt: new Date(phaseEndsAt).toISOString(),
        forcedUntil: forcedUntil ? new Date(forcedUntil).toISOString() : null,
      }),
    );
    return;
  }

  if (isUp()) {
    // Realistic-ish latency so charts have shape.
    setTimeout(() => {
      res.writeHead(200, { "content-type": "text/plain" });
      res.end("ok - flaky server is healthy\n");
    }, rand(20, 180));
    return;
  }

  const kind = mode === "forced-down" ? "503" : failureKind;
  if (kind === "hang") return; // never respond: the checker must time out
  if (kind === "reset") {
    req.socket.destroy();
    return;
  }
  res.writeHead(Number(kind), { "content-type": "text/plain" });
  res.end("flaky server is having a bad time\n");
});

server.listen(PORT, () => log(`listening on :${PORT}`));
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => server.close(() => process.exit(0)));
