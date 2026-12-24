#!/usr/bin/env bash
# One-time setup of the office server (Ubuntu 24.04, arm64 or x86). Run as: sudo bash server-setup.sh
# Safe to run twice. It prints no password: the database passwords go to /root/office-db-secrets (mode 600).
set -euo pipefail

if [ "$(id -u)" -ne 0 ]; then echo "Run with sudo." >&2; exit 1; fi
export DEBIAN_FRONTEND=noninteractive

echo "== 1. Swap (2 GB), so a small machine does not run out of memory"
if ! swapon --show | grep -q /swapfile; then
  fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile
  grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
  sysctl -w vm.swappiness=10 && echo 'vm.swappiness=10' > /etc/sysctl.d/99-swap.conf
fi

echo "== 2. Updates and programs"
apt-get update -y && apt-get upgrade -y
apt-get install -y --no-install-recommends \
  nginx certbot python3-certbot-nginx postgresql-16 postgresql-client-16 \
  tesseract-ocr tesseract-ocr-eng tesseract-ocr-hin tesseract-ocr-tel poppler-utils \
  libreoffice-writer libreoffice-calc libreoffice-impress rsync git curl ca-certificates \
  ufw fail2ban unattended-upgrades
if ! node -v 2>/dev/null | grep -q '^v20\.'; then
  curl -fsSL https://deb.nodesource.com/setup_20.x | bash - && apt-get install -y nodejs
fi

echo "== 3. Security updates install themselves every night"
dpkg-reconfigure -f noninteractive unattended-upgrades

echo "== 4. Firewall: only SSH, HTTP and HTTPS"
ufw allow OpenSSH && ufw allow 'Nginx Full' && ufw --force enable

echo "== 5. Block anyone who keeps guessing SSH logins"
cat > /etc/fail2ban/jail.d/sshd.local <<'EOF'
[sshd]
enabled = true
maxretry = 5
bantime = 1h
EOF
systemctl enable --now fail2ban && systemctl restart fail2ban

echo "== 6. SSH: keys only, no root login"
cat > /etc/ssh/sshd_config.d/90-office.conf <<'EOF'
PasswordAuthentication no
PermitRootLogin no
EOF
systemctl reload ssh

echo "== 7. The office user and its folders"
id office >/dev/null 2>&1 || useradd --system --create-home --home-dir /srv/office --shell /usr/sbin/nologin office
for d in /srv/office /srv/office-staging; do
  mkdir -p "$d/keys" "$d/www" "$d/backups"
  chown -R office: "$d" && chmod 750 "$d/keys" "$d/backups"
  # nginx may pass through the top folder (no listing) and read only the web pages.
  chmod 711 "$d" && chmod 755 "$d/www"
done

echo "== 8. PostgreSQL: live on 5432, staging on 5433, each with its own two logins"
pg_lsclusters | grep -q '^16 *staging' || pg_createcluster 16 staging --port 5433 --start
SECRETS=/root/office-db-secrets
touch "$SECRETS" && chmod 600 "$SECRETS"
make_db() { # $1 = port, $2 = label
  local port=$1 label=$2 admin_pw app_pw
  if grep -q "^${label}_DB_ADMIN_PASSWORD=" "$SECRETS"; then echo "   $label: already made"; return; fi
  admin_pw=$(openssl rand -hex 24); app_pw=$(openssl rand -hex 24)
  sudo -u postgres psql -p "$port" -v ON_ERROR_STOP=1 -q <<SQL
create role office_admin login nosuperuser nocreatedb nocreaterole nobypassrls password '${admin_pw}';
create role office_app login nosuperuser nocreatedb nocreaterole nobypassrls password '${app_pw}';
create database office;
revoke all on database office from public;
grant connect, create on database office to office_admin;
grant connect on database office to office_app;
\\c office
alter function pg_catalog.ts_match_vq(tsvector, tsquery) leakproof;
SQL
  printf '%s_DB_PORT=%s\n%s_DB_ADMIN_PASSWORD=%s\n%s_DB_APP_PASSWORD=%s\n' \
    "$label" "$port" "$label" "$admin_pw" "$label" "$app_pw" >> "$SECRETS"
  echo "   $label: made (passwords in $SECRETS)"
}
make_db 5432 LIVE
make_db 5433 STAGING

echo "== Done. Checks:"
node -v; psql --version; pg_lsclusters; ufw status | head -5; free -h | grep -i swap
