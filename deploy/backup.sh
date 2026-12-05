#!/usr/bin/env sh
# Nightly backup of the office's database. The files themselves live in Microsoft 365, which keeps
# their versions; this keeps everything else: who filed what, the registers, the stamps, the history.
#
# Run by root's cron (row-level security is forced on every table, even for office_admin, so only
# PostgreSQL's own superuser can see every row of every office):
#   sudo crontab -e
#   30 20 * * * /srv/office/office-server/deploy/backup.sh >> /srv/office/backups/backup.log 2>&1
# It reads the port and database name from the server's .env, keeps 30 nights, and copies to S3 if
# BACKUP_S3 is set (for example BACKUP_S3=s3://smru-office-backups). A backup holds what the papers
# say: keep it as carefully as the papers.
set -eu
[ "$(id -u)" -eq 0 ] || { echo "Run as root: only PostgreSQL's superuser sees every row." >&2; exit 1; }
cd "$(dirname "$0")/.."
. ./.env
# live: /srv/office/backups; staging: /srv/office-staging/backups (its .env sets BACKUP_DIR)
dir=${BACKUP_DIR:-/srv/office/backups}
mkdir -p "$dir"
file="$dir/office-$(date +%Y-%m-%d).dump"
umask 027
runuser -u postgres -- pg_dump -p "$DB_PORT" -d "$DB_NAME" --format=custom --no-owner > "$file.part"
mv "$file.part" "$file" && chown office:office "$file"
find "$dir" -name 'office-*.dump' -mtime +30 -delete
# The locked copy: S3 with Object Lock. The server's role may only upload; it can neither read, list nor
# delete there, so a person who took over this machine could not erase the copies.
if [ -n "${BACKUP_S3:-}" ]; then
  aws s3 cp "$file" "$BACKUP_S3/" --only-show-errors --region "${AWS_REGION:-ap-south-1}"
  echo "$(date) copied to $BACKUP_S3/"
fi
echo "$(date) backed up to $file ($(du -h "$file" | cut -f1))"
