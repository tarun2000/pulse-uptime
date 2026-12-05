#!/bin/sh
# Entrypoint of the generic "server" image: runs the api or the worker.
set -e
case "$PULSE_SERVICE" in
  api | worker) ;;
  *) echo "PULSE_SERVICE must be 'api' or 'worker' (got '$PULSE_SERVICE')" >&2; exit 1 ;;
esac

if [ "$PULSE_SERVICE" = "api" ] && [ "$RUN_MIGRATIONS" = "true" ]; then
  echo "applying migrations"
  (cd /repo/packages/db && npx prisma migrate deploy)
  if [ "$RUN_SEED" = "true" ]; then
    echo "seeding demo data (skipped if already present)"
    (cd /repo/packages/db && npx tsx prisma/seed.ts)
  fi
fi

exec node --enable-source-maps "/repo/apps/$PULSE_SERVICE/dist/index.js"
