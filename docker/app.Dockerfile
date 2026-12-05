# syntax=docker/dockerfile:1.7
# One Dockerfile, several targets:  api | worker | migrate | web | server (default, last stage)
# Build stages share the dependency layer so a rebuild after a code change is fast.

FROM node:22-bookworm-slim AS base
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates \
  && rm -rf /var/lib/apt/lists/* \
  && npm install -g pnpm@9.15.4
ENV NEXT_TELEMETRY_DISABLED=1 PNPM_HOME=/pnpm
WORKDIR /repo

# ── Dependencies (cached until a package.json or the lockfile changes) ────────
FROM base AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
COPY apps/api/package.json apps/api/
COPY apps/worker/package.json apps/worker/
COPY apps/web/package.json apps/web/
COPY apps/flaky/package.json apps/flaky/
COPY packages/shared/package.json packages/shared/
COPY packages/db/package.json packages/db/
# @pulse/db runs `prisma generate` on install, which needs the schema.
COPY packages/db/prisma packages/db/prisma
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store pnpm config set store-dir /pnpm/store && pnpm install --frozen-lockfile

# ── Server build: api + worker bundled with tsup ──────────────────────────────
FROM deps AS build-server
COPY . .
RUN pnpm --filter @pulse/api build && pnpm --filter @pulse/worker build

# ── Runtime images for api / worker / migrate ─────────────────────────────────
# They reuse the workspace node_modules (simple and reliable with pnpm + Prisma).
# A slimmer alternative is `pnpm deploy --prod`; see docs/ARCHITECTURE.md.
FROM build-server AS api
ENV NODE_ENV=production
USER node
EXPOSE 4000
HEALTHCHECK --interval=10s --timeout=3s --start-period=20s --retries=5 \
  CMD node -e "fetch('http://127.0.0.1:4000/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "--enable-source-maps", "apps/api/dist/index.js"]

FROM build-server AS worker
ENV NODE_ENV=production
USER node
CMD ["node", "--enable-source-maps", "apps/worker/dist/index.js"]

FROM build-server AS migrate
WORKDIR /repo/packages/db
CMD ["sh", "-c", "npx prisma migrate deploy && npx tsx prisma/seed.ts"]

# ── Web: Next.js standalone output ────────────────────────────────────────────
FROM deps AS build-web
COPY . .
# Baked in at build time: where the Next server proxies /api/* and where browsers open the socket.
ARG API_INTERNAL_URL=http://api:4000
ARG NEXT_PUBLIC_REALTIME_URL=http://localhost:4000
ENV API_INTERNAL_URL=$API_INTERNAL_URL NEXT_PUBLIC_REALTIME_URL=$NEXT_PUBLIC_REALTIME_URL
RUN pnpm --filter @pulse/web build

FROM node:22-bookworm-slim AS web
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0 PORT=3000
WORKDIR /app
COPY --from=build-web --chown=node:node /repo/apps/web/.next/standalone ./
COPY --from=build-web --chown=node:node /repo/apps/web/.next/static ./apps/web/.next/static
COPY --from=build-web --chown=node:node /repo/apps/web/public ./apps/web/public
USER node
EXPOSE 3000
CMD ["node", "apps/web/server.js"]

# ── Generic server image (the default target, used by PaaS hosts such as Railway) ─
# One image for both services: PULSE_SERVICE=api|worker picks the entrypoint. With
# RUN_MIGRATIONS=true the api applies migrations and the idempotent seed before starting.
FROM build-server AS server
ENV NODE_ENV=production PULSE_SERVICE=api
RUN chown -R node:node /repo/packages/db
USER node
CMD ["sh", "/repo/docker/start-server.sh"]
