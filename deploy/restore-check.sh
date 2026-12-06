#!/usr/bin/env sh
# Weekly proof that the newest backup can be restored. Run by root's cron:
#   30 21 * * 6 /srv/office/office-server/deploy/restore-check.sh >> /srv/office/backups/restore-check.log 2>&1
# It restores the newest dump of this site into a scratch database on the same PostgreSQL, counts the
# tables of the office schema and the migrations that ran, and drops the scratch database again.
# A backup that has never been restored is not yet a backup.
set -eu
[ "$(id -u)" -eq 0 ] || { echo "Run as root." >&2; exit 1; }
cd "$(dirname "$0")/.."
. ./.env
dir=${BACKUP_DIR:-/srv/office/backups}
newest=$(ls -1t "$dir"/office-*.dump 2>/dev/null | head -n 1)
if [ -z "$newest" ]; then
  echo "$(date) RESTORE CHECK FAILED: no backup in $dir"
  exit 1
fi
scratch="restore_check_$(date +%s)"
pg() { runuser -u postgres -- "$@"; }
cleanup() { pg dropdb -p "$DB_PORT" --if-exists "$scratch" >/dev/null 2>&1 || true; }
trap cleanup EXIT
pg createdb -p "$DB_PORT" "$scratch"
# The file is the office user's; the postgres login reads it through a pipe, never directly.
if ! pg pg_restore -p "$DB_PORT" -d "$scratch" --no-owner < "$newest"; then
  echo "$(date) RESTORE CHECK FAILED: $newest did not restore"
  exit 1
fi
tables=$(pg psql -p "$DB_PORT" -d "$scratch" -tAc "select count(*) from information_schema.tables where table_schema = 'office'")
ran=$(pg psql -p "$DB_PORT" -d "$scratch" -tAc 'select count(*) from office.knex_migrations')
if [ "$tables" -lt 10 ]; then
  echo "$(date) RESTORE CHECK FAILED: $newest restored only $tables tables"
  exit 1
fi
echo "$(date) restore check ok: $(basename "$newest") gave $tables tables and $ran migrations"
