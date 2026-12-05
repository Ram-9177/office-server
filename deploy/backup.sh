#!/usr/bin/env sh
# Nightly backup of the office's database. The files themselves live in Microsoft 365, which keeps
# their versions; this keeps everything else: who filed what, the registers, the stamps, the history.
#
# Run by cron as the office user, for example at 01:30 India time:
#   30 1 * * * /srv/office/office-server/deploy/backup.sh >> /srv/office/backups/backup.log 2>&1
# It reads the admin login from the server's .env, keeps 30 nights, and copies to S3 if BACKUP_S3 is set
# (for example BACKUP_S3=s3://smru-office-backups). A backup holds what the papers say: keep it as
# carefully as the papers.
set -eu
cd "$(dirname "$0")/.."
. ./.env
# live: /srv/office/backups; staging: /srv/office-staging/backups (its .env sets BACKUP_DIR)
dir=${BACKUP_DIR:-/srv/office/backups}
mkdir -p "$dir"
file="$dir/office-$(date +%Y-%m-%d).dump"
PGPASSWORD="$DB_ADMIN_PASSWORD" pg_dump -h "$DB_HOST" -p "$DB_PORT" -U office_admin -d "$DB_NAME" \
  --format=custom --no-owner --file="$file.part"
mv "$file.part" "$file"
find "$dir" -name 'office-*.dump' -mtime +30 -delete
if [ -n "${BACKUP_S3:-}" ]; then aws s3 cp "$file" "$BACKUP_S3/" --only-show-errors; fi
echo "$(date) backed up to $file"
