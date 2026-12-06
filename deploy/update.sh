#!/usr/bin/env sh
# Update one environment to the newest code of its branch, build, migrate and restart.
#   staging: sudo /srv/office-staging/office-server/deploy/update.sh staging    (follows development)
#   live:    sudo /srv/office/office-server/deploy/update.sh live v1.0.1         (a release tag only)
# A backup is taken first. Run as root (it uses sudo -u office and systemctl).
set -eu
env=${1:-}
case "$env" in
  staging) base=/srv/office-staging; host=staging.office.smru.edu.in; ref=origin/development; unit=office-server-staging ;;
  live) base=/srv/office; host=office.smru.edu.in; ref=${2:?"Give the release tag for live, like v1.0.1"}; unit=office-server ;;
  *) echo "Say staging or live" >&2; exit 2 ;;
esac
as() { sudo -u office "$@"; }
"$base/office-server/deploy/backup.sh"
for repo in office-server office-ui; do
  cd "$base/$repo" && as git fetch --tags --prune origin && as git checkout --quiet "$ref"
done
cd "$base/office-server" && as npm ci && as npm run build && as npm run db:migrate
cd "$base/office-ui" && as npm ci && as env VITE_API_URL="https://$host/api" npm run build
as rsync -a --delete dist/ "$base/www/"
systemctl restart "$unit"
sleep 3
systemctl --no-pager --lines=5 status "$unit"
echo "$env is on $(cd "$base/office-server" && git describe --tags --always)"
