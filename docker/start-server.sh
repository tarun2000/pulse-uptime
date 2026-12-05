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

# Append a query parameter unless the URL already has it.
with_param() {
  case "$1" in
    *[?\&]"${2%%=*}"=*) printf %s "$1" ;;
    *\?*) printf %s "$1&$2" ;;
    *) printf %s "$1?$2" ;;
  esac
}

# Supabase's session pooler (port 5432) allows only 15 clients for the whole project, and old and
# new containers overlap during a deploy. So the app itself goes through the TRANSACTION pooler
# (port 6543, many clients share the database connections), while migrations, which need a
# session, keep using 5432 with a single connection.
MIGRATE_DATABASE_URL="$(with_param "$DATABASE_URL" connection_limit=1)"
case "$DATABASE_URL" in
  *pooler.supabase.com:5432*)
    DATABASE_URL="$(printf %s "$DATABASE_URL" | sed 's#pooler\.supabase\.com:5432#pooler.supabase.com:6543#')"
    DATABASE_URL="$(with_param "$DATABASE_URL" pgbouncer=true)"
    export DATABASE_URL
    echo "database: app via Supabase transaction pooler (6543), migrations via session pooler (5432)"
    ;;
esac

if [ "$PULSE_SERVICE" != "worker" ] && [ "$RUN_MIGRATIONS" = "true" ]; then
  echo "applying migrations"
  attempt=1
  while :; do
    if out=$(cd /repo/packages/db && DATABASE_URL="$MIGRATE_DATABASE_URL" npx prisma migrate deploy 2>&1); then
      printf '%s\n' "$out"
      break
    fi
    printf '%s\n' "$out"
    if [ "$attempt" -ge 4 ]; then
      # The usual cause is the previous container still holding the session pooler's slots
      # during a rolling deploy. Schema changes are rare; start anyway so the deploy can finish,
      # and the next deploy applies anything pending.
      if printf %s "$out" | grep -q "EMAXCONNSESSION\|max clients reached"; then
        echo "WARNING: could not get a migration connection (pooler full); starting without migrating" >&2
        break
      fi
      echo "migrations failed after $attempt attempts" >&2
      exit 1
    fi
    echo "migrate failed (attempt $attempt), retrying in $((attempt * 5))s"
    sleep $((attempt * 5))
    attempt=$((attempt + 1))
  done
  if [ "$RUN_SEED" = "true" ]; then
    echo "seeding demo data (existing demo data is kept)"
    (cd /repo/packages/db && DATABASE_URL="$(with_param "$DATABASE_URL" connection_limit=2)" npx tsx prisma/seed.ts)
  fi
fi

if [ "$PULSE_SERVICE" = "all" ]; then
  exec node /repo/docker/all-in-one.mjs
fi
exec node --enable-source-maps "/repo/apps/$PULSE_SERVICE/dist/index.js"
