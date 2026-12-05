#!/usr/bin/env bash
# First install of one environment, after server-setup.sh and the two GitHub deploy keys.
#   sudo bash first-install.sh staging <server-branch-or-tag> <ui-branch-or-tag>
#   sudo bash first-install.sh live v1.0.0 v1.0.0
# It downloads and builds the code, makes the sign-in keys, writes .env (database values from
# /root/office-db-secrets; nothing is printed), makes the tables, installs the service and the nightly
# backup. It does NOT start the API: that waits for the Microsoft 365 values (MS_*) in .env.
set -euo pipefail
[ "$(id -u)" -eq 0 ] || { echo "Run with sudo." >&2; exit 1; }
env=${1:?"Say staging or live"}; sref=${2:?"Give the office-server branch or tag"}; uref=${3:?"Give the office-ui branch or tag"}
case "$env" in
  staging) base=/srv/office-staging; host=staging.office.smru.edu.in; port=3001; label=STAGING; unit=office-server-staging; when="45 20" ;;
  live)    base=/srv/office;         host=office.smru.edu.in;         port=3000; label=LIVE;    unit=office-server;         when="30 20" ;;
  *) echo "Say staging or live" >&2; exit 2 ;;
esac
as() { sudo -u office -H "$@"; }

echo "== 1. Code"
for repo in office-server office-ui; do
  ref=$sref; [ "$repo" = office-ui ] && ref=$uref
  if [ ! -d "$base/$repo/.git" ]; then as git clone --quiet "git@github-$repo:Ram-9177/$repo.git" "$base/$repo"; fi
  cd "$base/$repo" && as git fetch --quiet --tags --prune origin
  if as git rev-parse --verify --quiet "origin/$ref" >/dev/null; then as git checkout --quiet -B "$ref" "origin/$ref"
  else as git checkout --quiet "$ref"; fi
  echo "   $repo at $(as git describe --tags --always)"
done

echo "== 2. Sign-in keys (stay on this machine)"
if [ ! -f "$base/keys/signin.pem" ]; then
  as openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:3072 -out "$base/keys/signin.pem" 2>/dev/null
  as openssl pkey -in "$base/keys/signin.pem" -pubout -out "$base/keys/signin.pub.pem"
  chmod 600 "$base/keys/signin.pem"
fi

echo "== 3. Settings (.env)"
envf="$base/office-server/.env"
if [ ! -f "$envf" ]; then
  # shellcheck disable=SC1091
  . /root/office-db-secrets
  dbport_var="${label}_DB_PORT"; app_var="${label}_DB_APP_PASSWORD"; adm_var="${label}_DB_ADMIN_PASSWORD"
  install -o office -g office -m 600 /dev/null "$envf"
  cat > "$envf" <<EOF
NODE_ENV=production
PORT=$port
MODULE_ID=office
DB_HOST=127.0.0.1
DB_PORT=${!dbport_var}
DB_NAME=office
DB_APP_PASSWORD=${!app_var}
DB_ADMIN_PASSWORD=${!adm_var}
AUTH_PUBLIC_KEY_PATH=$base/keys/signin.pub.pem
SIGNIN_PRIVATE_KEY_PATH=$base/keys/signin.pem
BACKUP_DIR=$base/backups
VAULT=microsoft
# Fill these from the Microsoft setup page, then: sudo systemctl enable --now $unit
MS_TENANT_ID=
MS_CLIENT_ID=
MS_CLIENT_SECRET=
MS_SITE_ID=
MS_DRIVE_ID=
# Printed by: npm run office:setup -- --file deploy/office.json
OFFICE_ORG_ID=
OFFICE_CAMPUS_ID=
EOF
fi

echo "== 4. Build"
cd "$base/office-server" && as npm ci --no-audit --no-fund --loglevel=error && as npm run --silent build
cd "$base/office-ui" && as npm ci --no-audit --no-fund --loglevel=error && as env VITE_API_URL="https://$host/api" npm run --silent build
as rsync -a --delete dist/ "$base/www/"

echo "== 5. Tables"
cd "$base/office-server" && as npm run --silent db:migrate

echo "== 6. Service (installed, not started) and nightly backup (02:00/02:15 India time)"
cp "$base/office-server/deploy/$unit.service" /etc/systemd/system/ && systemctl daemon-reload
# Root's cron: only PostgreSQL's superuser sees every row (row-level security is forced).
line="$when * * * $base/office-server/deploy/backup.sh >> $base/backups/backup.log 2>&1"
( crontab -l 2>/dev/null | grep -vF "$base/office-server/deploy/backup.sh" || true; echo "$line" ) | crontab -
"$base/office-server/deploy/backup.sh" | tail -n 1

echo "== Done: $env is built and its tables are made. Waiting for the MS_* values in $envf."
