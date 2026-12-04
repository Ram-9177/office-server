# Security note — batch 14, going live

4 December 2026.

| Risk | What stops it | Proved by |
|---|---|---|
| The server starts half-configured in production | It refuses and names each missing setting; the stand-in vault is refused | tried by hand on the build |
| The dev page or bench reaches production | They exist only in development | tried by hand: 401 on the build |
| The first admin's password leaks | Printed once, never stored, must be changed before any pass | `tests/setup/office.test.ts` |
| Real names in Git | `deploy/office.json` is ignored | `.gitignore` |
| The private key is readable by others | Mode 600, owner `office`, outside the code folder; the unit reads it read-only | `deploy/GO_LIVE.md` |
| A lost database | Nightly `pg_dump`, 30 nights, a monthly restore test | `deploy/backup.sh` |
| The server is given more than it needs | systemd: no new privileges, read-only system, private temp | `deploy/office-server.service` |
| Search slow enough to stop the office | Two indexes and one pass: 9 s to 0.5 s on 20,000 papers | measured |

Deliberate breaks: 6 in the setup command and the search, all caught (one after a new test).

Open: the unit, nginx and backup were not run on a real server; HTTPS comes from certbot on the day.
