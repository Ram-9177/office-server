# Batch 14 — the full test, the load measure, and going live

Built on 4 December 2026.

## What it adds

- **A production build and start:** `npm run build` (to `dist/`), `npm start`. `npm run check` now ends
  with the build, so a change that breaks it is caught. Tried as production: it refuses to start with a
  setting missing and names it; health and sign-in answer; the dev page and the bench do not exist.
- **Setting up the real office without the platform:** `npm run office:setup -- --file deploy/office.json`
  writes the organisation, the office, its people and the first admin (admin role and a login with a
  password to start with, printed once, never stored). Running it again adds people and changes nothing
  else. Example: `deploy/office.example.json`. The real file is never in Git.
- **The load measure on a year of data:** `npm run load:year` fills the practice database with 20,000
  papers with their words and 6,000 register lines.
- **Search made fast enough for a year:** it took 9 seconds per search on 20,000 papers. Two causes, both
  mended (migration `20261204140000_search_speed`): the words table had no index that starts with the
  paper, and the search read every paper's words instead of asking the word index. It also counted and
  paged in two passes; now one.
- **Going live:** `deploy/GO_LIVE.md` (the steps), `deploy/office-server.service` (systemd),
  `deploy/nginx.conf`, `deploy/backup.sh` (nightly database backup, 30 nights, optional S3).

## Measured (2-processor test machine, a year of made-up papers)

| What | One call | Many at once |
|---|---|---|
| Search, every paper matching | 0.49 s | 10 in the air: 3.7 s median (before the last two mends) |
| Search, nothing matching | 0.24 s | — |
| Register list | 0.02 s | 1,000 people: 80 ms median, 104 ms 95th (10 in the air) |
| Papers of a Matter (10,000 in it) | — | 1,000 people, 100 in the air: 408 ms median, 464 ms 95th |

The made-up papers all share 50 words, so every common search matches all 20,000: real papers are
searched faster. A 5 to 6 person office never has 10 searches in the air.

## Not done here, on purpose

- Cutting `release/1.0.0`, merging into `main` and tagging `v1.0.0`: Sri's acts (the branch rule).
- Running the systemd unit, nginx site and backup script on a real server.
- Microsoft 365 and real mailboxes: need Sri's setup.
