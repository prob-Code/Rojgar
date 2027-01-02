#!/bin/sh
# Runs once when the primary Postgres volume is first created.
set -e
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<SQL
CREATE USER replicator WITH REPLICATION ENCRYPTED PASSWORD '${REPLICATION_PASSWORD}';
SQL
cat >> "$PGDATA/pg_hba.conf" <<HBA
host replication replicator all scram-sha-256
HBA
