# Security note — batch 10, Microsoft Graph vault and sync tick

4 December 2026. MacBook (macOS), Node v20.20.2, Homebrew PostgreSQL 16.10.

## What could go wrong, and what stops it

| Risk | What stops it | Proved by |
|---|---|---|
| Microsoft OAuth client secrets or bearer headers leak outside `src/auth/` | `createMicrosoftTokenProvider` and `externalApiHeaders` isolate token exchange and header building under `src/auth/external.ts`; secrets use `Secret` | `tests/auth/app.test.ts`, `tests/config.test.ts`, `tests/vault/graph.test.ts` |
| One organisation or campus reads or stats another's files in the shared SharePoint drive | `siteKey` validates `orgId`/`campusId` against `^[A-Za-z0-9-]+$`, prefixes all paths under `offices/{orgId}/{campusId}/...`, and `statRaw`/`whereFromParentPath` reject items outside that prefix | `tests/vault/graph.test.ts` |
| Unprivileged roles trigger background sync ticks or inspect sync state | `POST /sync/tick` (`office.inbox.add`) and `GET /sync/status` (`office.inbox.view`) both pass through `route()` with `officeAsAWhole` | `tests/routes/sync.test.ts` |
| Stale or expired Graph delta tokens miss changes or crash sync | `changes()` catches `410`/`400` from Graph and resets cleanly to a fresh delta scan | `tests/vault/graph.test.ts` |

## Checked

- `office-server`: 60 test files / 715 tests + `check:fresh-db` (14 migrations, 30 tables).
- `office-ui`: 15 test files / 279 tests (`Sync.test.tsx` at both 390 and 1440px).
- Deliberate breaks: 6 of 6 caught in `office-server` (`src/vault/graph.ts`, `src/routes/sync.ts`), 2 of 2 caught in `office-ui` (`src/screens/Inbox.tsx`).
