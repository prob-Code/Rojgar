#!/usr/bin/env bash
# Daily encrypted Postgres backup to Cloudflare R2.
# Run from the repo root on the Oracle VM, e.g. via cron:
#   30 2 * * * cd /home/ubuntu/Rojgar && ./deploy/backup.sh >> /var/log/rojgar-backup.log 2>&1
#
# Requires: BACKUP_PASSPHRASE in .env, and rclone configured with an
# R2 remote named "r2" (rclone config -> S3 -> Cloudflare R2).
set -euo pipefail
cd "$(dirname "$0")/.."
set -a; source .env; set +a
: "${BACKUP_PASSPHRASE:?set BACKUP_PASSPHRASE in .env}"
: "${R2_BUCKET:?set R2_BUCKET in .env}"

STAMP="$(date +%Y%m%d-%H%M%S)"
FILE="rojgar-db-${STAMP}.sql.gz.enc"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

docker compose exec -T postgres pg_dump -U rojgar rojgar \
  | gzip \
  | openssl enc -aes-256-cbc -salt -pbkdf2 -pass env:BACKUP_PASSPHRASE \
  > "$TMP/$FILE"

rclone copy "$TMP/$FILE" "r2:${R2_BUCKET}/backups/"
echo "Backup uploaded: backups/$FILE"

# Restore (test this before launch):
#   rclone copy r2:${R2_BUCKET}/backups/<file> .
#   openssl enc -d -aes-256-cbc -pbkdf2 -pass env:BACKUP_PASSPHRASE -in <file> \
#     | gunzip | docker compose exec -T postgres psql -U rojgar rojgar
