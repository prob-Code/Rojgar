#!/bin/sh
# Read-replica bootstrap: clone the primary with pg_basebackup on first
# start, then run Postgres in hot-standby (read-only) mode.
# Enabled only with: docker compose --profile replicas up -d
set -e
PGDATA="${PGDATA:-/var/lib/postgresql/data}"

if [ ! -s "$PGDATA/PG_VERSION" ]; then
  echo "Cloning primary for read replica..."
  until PGPASSWORD="$REPLICATION_PASSWORD" pg_basebackup \
      -h postgres -U replicator -D "$PGDATA" -Fp -Xs -P -R; do
    echo "Primary not ready for replication yet, retrying in 3s..."
    sleep 3
  done
  chmod 700 "$PGDATA"
fi

exec docker-entrypoint.sh postgres
