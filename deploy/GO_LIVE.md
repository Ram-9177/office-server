# Going live: the Chairman's Office app on SMRU's server

For Sri, and whoever runs the server. Every step is a command to type or a box to tick. Nothing here was
run on a real server yet: it was tried on a test machine (the production build, its refusals, the sign-in,
the setup command, OCR). Do it first on a test server, then on the real one.

## What runs where

| Part | What | Where |
|---|---|---|
| Web app | The files of `npm run build` in `office-ui` | nginx, `/srv/office/www` |
| API | `office-server`, built with `npm run build`, run by systemd | the same machine, port 3000, behind nginx at `/api` |
| Database | PostgreSQL 16 | Amazon RDS, or the same machine |
| Files | Microsoft 365 (SharePoint, through Graph) | Microsoft, set up by the Microsoft setup page |
| OCR and old files | Tesseract, Poppler, LibreOffice | the same machine |

A small office needs one machine: 2 processors and 4 GB of memory (AWS `t3.medium`, Ubuntu 24.04).
Measured on a 2-processor machine with a year of papers (20,000), one search takes 0.25 to 0.5 seconds.

## Two environments: staging and live (Sri, 5 December 2026)

The Chairman's Office app stands alone, apart from ONE Desk: its own machine, its own database, its own
addresses. It runs twice on that machine:

| | Live | Staging |
|---|---|---|
| Address | https://office.smru.edu.in | https://staging.office.smru.edu.in |
| Code | a release tag from `main` (`v1.0.0`, …) | the newest `development` |
| Folder | `/srv/office` | `/srv/office-staging` |
| API port | 3000 | 3001 |
| systemd unit | `office-server` | `office-server-staging` |
| nginx site | `deploy/nginx.conf` | `deploy/nginx-staging.conf` (not shown to search engines) |
| Database | PostgreSQL 16 on port 5432, database `office` | a second PostgreSQL 16 cluster on port 5433, database `office` |
| Files (vault) | the office's SharePoint library | a separate staging library on the same site: never the live papers |
| People and papers | the real office | made-up people and papers only |
| Update | `sudo deploy/update.sh live v1.0.1` | `sudo deploy/update.sh staging` |

Staging has its own PostgreSQL cluster because the two logins (`office_admin`, `office_app`) have fixed
names: a second cluster lets staging have them with their own passwords, so a staging password never
opens the live database. Make it once:

```
sudo pg_createcluster 16 staging --port 5433 --start
sudo -u postgres psql -p 5433    # then the same create role / create database lines as in step 1
```

The web app of each is built the same way; `update.sh` does it. Every change goes to staging first, is
tried there, and only then is released to live (the branch rule: `development` → `release/x.y.z` → `main`).

DNS: two A records, `office.smru.edu.in` and `staging.office.smru.edu.in`, to the machine's Elastic IP.
Then one certificate each: `sudo certbot --nginx -d office.smru.edu.in` and
`sudo certbot --nginx -d staging.office.smru.edu.in`.

For staging, do steps 2 to 7 below with `/srv/office-staging` in place of `/srv/office`, port 3001,
`DB_PORT=5433`, `BACKUP_DIR=/srv/office-staging/backups` in its `.env`, its own key pair in
`/srv/office-staging/keys`, `deploy/office-server-staging.service` and `deploy/nginx-staging.conf`.

## The short way (used on 5 December 2026)

Two scripts do steps 1 to 7 below. They were run on the real machine (AWS Mumbai, t4g.small, Ubuntu 24.04):

```
sudo bash deploy/server-setup.sh                         # once: swap, programs, firewall, fail2ban, SSH keys only, both databases
sudo bash deploy/first-install.sh staging <branch> <branch>   # code, keys, .env, build, tables, service, nightly backup
sudo bash deploy/first-install.sh live <tag> <tag>
```

The code is read with one read-only GitHub deploy key per repository, kept in `/srv/office/.ssh`.
The database passwords are made on the machine and kept in `/root/office-db-secrets`; they are never shown.
Since Batch 16 nothing else is done on the server. The install starts the API and prints each site's
one-time **setup link**. Open it: name the organisation and the office, and make the first admin (you
choose the password there). Then sign in and open **Admin → Connections**: paste the Microsoft 365
tenant id, client id and client secret, paste the SharePoint site's address, pick its library, test,
switch on. AI inside the app is connected the same way (Claude, OpenAI or Gemini). A pasted key is
sealed with the server's own `SETTINGS_KEY` and never shown again. Keep `SETTINGS_KEY`: without it the
pasted keys must be pasted again.

## 1. The machine (once)

```
sudo apt update && sudo apt install -y nginx certbot python3-certbot-nginx postgresql-client \
  tesseract-ocr tesseract-ocr-eng tesseract-ocr-hin tesseract-ocr-tel poppler-utils \
  libreoffice-writer libreoffice-calc libreoffice-impress rsync --no-install-recommends
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash - && sudo apt install -y nodejs
sudo useradd --system --create-home --home-dir /srv/office --shell /usr/sbin/nologin office
sudo mkdir -p /srv/office/keys /srv/office/www /srv/office/backups && sudo chown -R office: /srv/office
sudo mkdir -p /srv/office-staging/keys /srv/office-staging/www /srv/office-staging/backups && sudo chown -R office: /srv/office-staging
```

Database: make a PostgreSQL 16 database (RDS is easiest: backups and updates are Amazon's). Then make
the two logins and the schema, as the database's master user:

```
create role office_admin login nosuperuser nocreatedb nocreaterole nobypassrls password '<a long random password>';
create role office_app login nosuperuser nocreatedb nocreaterole nobypassrls password '<another long random password>';
create database office;
revoke all on database office from public;
grant connect, create on database office to office_admin;
grant connect on database office to office_app;
```

(The same as `npm run db:up` does for the practice database. `npm run db:migrate` then makes the `office`
schema and every table, with row-level security; neither login may skip it.)

## 2. The code

```
sudo -u office git clone https://github.com/Ram-9177/office-server.git /srv/office/office-server
sudo -u office git clone https://github.com/Ram-9177/office-ui.git /srv/office/office-ui
```

Check out the release (for example `git checkout v1.0.0`, once Sri has tagged it). Then:

```
cd /srv/office/office-server && sudo -u office npm ci && sudo -u office npm run build
cd /srv/office/office-ui && sudo -u office npm ci
sudo -u office env VITE_API_URL=https://office.smru.edu.in/api npm run build && sudo -u office cp -r dist/* /srv/office/www/
```

## 3. The keys (never in Git, never in chat)

The server signs passes with a private key and checks them with its public half:

```
cd /srv/office/keys
sudo -u office openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:3072 -out signin.pem
sudo -u office openssl pkey -in signin.pem -pubout -out signin.pub.pem
sudo chmod 600 signin.pem
```

## 4. The settings

Copy `/srv/office/office-server/.env.example` to `.env` (mode 600, owner `office`) and fill:

- `NODE_ENV=production`, `PORT=3000`, `MODULE_ID=office`
- the database: `DB_HOST`, `DB_PORT`, `DB_NAME=office`, `DB_APP_PASSWORD`, `DB_ADMIN_PASSWORD`
- `AUTH_PUBLIC_KEY_PATH=/srv/office/keys/signin.pub.pem`, `SIGNIN_PRIVATE_KEY_PATH=/srv/office/keys/signin.pem`
- `VAULT=microsoft` and the `MS_*` values from the Microsoft setup page
- `AI_PROVIDER` and `AI_API_KEY` only when AI inside the app is wanted (batch 12)
- `OFFICE_ORG_ID` and `OFFICE_CAMPUS_ID`: printed by step 5

The server refuses to start while anything is missing, and says what.

## 5. The tables, the office and the first admin

```
cd /srv/office/office-server
sudo -u office npm run db:migrate
sudo -u office cp deploy/office.example.json deploy/office.json   # then write the real names in it
sudo -u office npm run office:setup -- --file deploy/office.json
```

The setup prints `OFFICE_ORG_ID` and `OFFICE_CAMPUS_ID` (put them in `.env`) and the first admin's
password, once. Give it to the admin in person. `deploy/office.json` gets the ids written back: keep it,
and run the setup again with more people when someone joins. It is not in Git (it holds real names).

## 6. Start it

```
sudo cp deploy/office-server.service /etc/systemd/system/ && sudo systemctl daemon-reload
sudo systemctl enable --now office-server && sudo journalctl -u office-server -n 20
sudo mkdir -p /etc/nginx/snippets
sudo cp deploy/nginx-security-headers.conf /etc/nginx/snippets/office-security-headers.conf
sudo cp deploy/nginx.conf /etc/nginx/sites-available/office
sudo ln -s /etc/nginx/sites-available/office /etc/nginx/sites-enabled/ && sudo nginx -t && sudo systemctl reload nginx
sudo certbot --nginx -d office.smru.edu.in
```

The log's second line says which reading programs and OCR languages it found.

## 7. Backups

```
sudo crontab -e      # root's: row-level security is forced, so only PostgreSQL's superuser sees every row
30 20 * * * /srv/office/office-server/deploy/backup.sh >> /srv/office/backups/backup.log 2>&1
```

Once a month, restore last night's backup into a spare database and open it: a backup never restored is
not yet a backup. (`sudo -u postgres pg_restore -d <spare> /srv/office/backups/office-<day>.dump`)

## 8. The first morning

1. Open the site. Sign in as the admin with the password from step 5, and choose your own.
2. Set up the authenticator app (Your sign-in).
3. Logins: give each person a login. Roles: give each person their role.
4. Inbox: drop one paper, file it, Mark Final, record where it went.
5. Old files: copy one old folder into the Legacy library, Look for old files, search a word from it.

## Updating later

```
cd /srv/office/office-server && sudo -u office git fetch && sudo -u office git checkout <new tag>
sudo -u office npm ci && sudo -u office npm run build && sudo -u office npm run db:migrate
sudo systemctl restart office-server
```

Then the web app as in step 2. Migrations only ever add; a backup is taken first (step 7) by habit.

## What is not checked yet

- Nothing has run against the real Microsoft tenant or real mailboxes: do the Microsoft setup and try
  them on the test server first.
- The systemd unit, nginx site and backup script were written for Ubuntu 24.04 and not yet run.
- The load measure was on made-up papers whose words all match common searches: real papers search faster.
