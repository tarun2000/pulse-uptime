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

# Append a connection cap unless the URL already has one (pooled databases have tight limits).
with_limit() {
  case "$1" in
    *connection_limit=*) printf %s "$1" ;;
    *\?*) printf %s "$1&connection_limit=$2" ;;
    *) printf %s "$1?connection_limit=$2" ;;
  esac
}

if [ "$PULSE_SERVICE" != "worker" ] && [ "$RUN_MIGRATIONS" = "true" ]; then
  echo "applying migrations"
  # Retry: during a deploy the previous container still holds connections for a few seconds.
  attempt=1
  until (cd /repo/packages/db && DATABASE_URL="$(with_limit "$DATABASE_URL" 1)" npx prisma migrate deploy); do
    [ "$attempt" -ge 5 ] && { echo "migrations failed after $attempt attempts" >&2; exit 1; }
    echo "migrate failed (attempt $attempt), retrying in $((attempt * 5))s"
    sleep $((attempt * 5))
    attempt=$((attempt + 1))
  done
  if [ "$RUN_SEED" = "true" ]; then
    echo "seeding demo data (existing demo data is kept)"
    (cd /repo/packages/db && DATABASE_URL="$(with_limit "$DATABASE_URL" 2)" npx tsx prisma/seed.ts)
  fi
fi

if [ "$PULSE_SERVICE" = "all" ]; then
  exec node /repo/docker/all-in-one.mjs
fi
exec node --enable-source-maps "/repo/apps/$PULSE_SERVICE/dist/index.js"
