#!/usr/bin/env sh
# Update one environment to the newest code of its branch, build, migrate and restart.
#   staging: sudo /srv/office-staging/office-server/deploy/update.sh staging    (follows development)
#            The first time, staging is filled with the whole made-up office and a year of papers, and
#            its one-time logins are kept in /srv/office-staging/staging-logins.txt (sudo cat it).
#            To fill it again from zero: ... update.sh staging --seed  (wipes staging, never live).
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
# Search needs the word match marked leak-proof, so that row-level security lets its index answer
# (Batch 37: 5 s and more at 80,000 papers without it, under 0.1 s with it). Once per database; harmless again.
dbport=$(grep '^DB_PORT=' "$base/office-server/.env" | cut -d= -f2)
dbname=$(grep '^DB_NAME=' "$base/office-server/.env" | cut -d= -f2)
sudo -u postgres psql -p "${dbport:-5432}" -d "${dbname:-office}" -v ON_ERROR_STOP=1 -qc \
  'alter function pg_catalog.ts_match_vq(tsvector, tsquery) leakproof'
# Both: the office's own address, for the links the app mails (8 Dec: logins and "forgot password").
as grep -q '^OFFICE_URL=.' "$base/office-server/.env" ||
  echo "OFFICE_URL=https://$host" | as tee -a "$base/office-server/.env" >/dev/null
# Staging always says so in its .env: the seed and the stand-in vault are allowed only there (7 Dec:
# a staging set up before first-install.sh wrote this line could not be seeded, and would not restart).
if [ "$env" = staging ]; then
  as grep -q '^OFFICE_STAGE=staging$' "$base/office-server/.env" ||
    echo 'OFFICE_STAGE=staging' | as tee -a "$base/office-server/.env" >/dev/null
fi
# Staging only: the made-up office, the first time or when asked (6 Dec, Sri). Live is never seeded.
seeding=no
if [ "$env" = staging ] && { [ ! -f "$base/.seeded" ] || [ "${2:-}" = "--seed" ]; }; then
  seeding=yes
  envf="$base/office-server/.env"
  # Its made-up papers' files stay on its own disk: Microsoft's account is never filled with them.
  as mkdir -p "$base/vault"
  # As the office user, so the file stays theirs and private.
  as sed -i '/^VAULT=/d;/^VAULT_DIR=/d' "$envf"
  printf 'VAULT=standin\nVAULT_DIR=%s/vault\n' "$base" | as tee -a "$envf" >/dev/null
  cd "$base/office-server" && as npm run staging:seed -- --wipe-staging --papers 20000 \
    --logins-file "$base/staging-logins.txt"
fi
cd "$base/office-ui" && as npm ci && as env VITE_API_URL="https://$host/api" npm run build
as rsync -a --delete dist/ "$base/www/"
systemctl restart "$unit"
if [ "$seeding" = yes ]; then
  # A working fortnight played through the running server, as each made-up person.
  for _ in 1 2 3 4 5 6 7 8 9 10 11 12; do
    curl -fs "http://127.0.0.1:$(grep '^PORT=' "$base/office-server/.env" | cut -d= -f2)/health" >/dev/null && break
    sleep 5
  done
  cd "$base/office-server" && as npm run staging:story
  touch "$base/.seeded"
  echo "Staging is filled. Its logins and roles: sudo cat $base/staging-logins.txt"
fi
sleep 3
systemctl --no-pager --lines=5 status "$unit"
echo "$env is on $(cd "$base/office-server" && git describe --tags --always)"
