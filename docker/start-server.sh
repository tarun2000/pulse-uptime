#!/bin/sh
# Entrypoint of the generic "server" image.
# Runs the api, the worker, or "all" (api + worker + demo server in one container).
set -e
case "$PULSE_SERVICE" in
  api | worker | all) ;;
  *) echo "PULSE_SERVICE must be 'api', 'worker' or 'all' (got '$PULSE_SERVICE')" >&2; exit 1 ;;
esac

if [ "$PULSE_SERVICE" = "all" ] && [ -z "$FLAKY_URL" ] && [ -n "${APP_PUBLIC_API_URL:-$RENDER_EXTERNAL_URL}" ]; then
  # The seed needs the same URL the supervisor will give the demo monitor.
  FLAKY_URL="$(printf %s "${APP_PUBLIC_API_URL:-$RENDER_EXTERNAL_URL}" | sed 's#/$##')/demo-target/health"
  export FLAKY_URL
fi

if [ "$PULSE_SERVICE" != "worker" ] && [ "$RUN_MIGRATIONS" = "true" ]; then
  echo "applying migrations"
  (cd /repo/packages/db && npx prisma migrate deploy)
  if [ "$RUN_SEED" = "true" ]; then
    echo "seeding demo data (skipped if already present)"
    (cd /repo/packages/db && npx tsx prisma/seed.ts)
  fi
fi

if [ "$PULSE_SERVICE" = "all" ]; then
  exec node /repo/docker/all-in-one.mjs
fi
exec node --enable-source-maps "/repo/apps/$PULSE_SERVICE/dist/index.js"
