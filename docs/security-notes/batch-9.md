# Security note — batch 9, mail (many mailboxes)

4 December 2026. MacBook (macOS), Node v20.20.2, Homebrew PostgreSQL 16.10.

## What could go wrong, and what stops it

| Risk | What stops it | Proved by |
|---|---|---|
| A personal folder or private pre-cutover mail enters the office store | `ingestMailboxMessages` skips `Personal` folders, ignores messages earlier than `start_date`, and drops bulk newsletters (`unsubscribe`) | `mail.test.ts` |
| Staff connect or read Chairman-only mailboxes without trust | `POST /mailboxes` requires `office.mail.chairman` for `visibility: 'chairman'`; `GET /mail` and `POST /mail/:id/file` filter out Chairman-only rows unless the caller holds `office.mail.chairman` | `mail.test.ts` |
| Staff hide or tamper with another person's email | `POST /mail/:id/hide` checks `owner_ids.includes(user.userId)` (`403 NOT_YOURS`) and records an entry via `route()`; hidden rows are excluded from `GET /mail`, `POST /mail/:id/file`, and `GET /search` | `mail.test.ts` |
| Mail data leaks across organisations/campuses or is altered | `office.mailboxes`, `office.mail_messages`, and `office.mail_notices` have `ENABLE` + `FORCE` row-level security (`office.protect_table`) | `row-level-security.test.ts`, `mail.test.ts`, `schema.test.ts` |
| Outbound OAuth token handling scatters `Authorization` / `Bearer` strings | Outbound provider headers are isolated in `src/auth/external.ts` | `tests/auth/app.test.ts` |

## Checked

- `office-server`: 58 test files / 710 tests + `check:fresh-db` (14 migrations, 30 tables).
- `office-ui`: 14 test files / 275 tests (`Mail.test.tsx` at both 390 and 1440px).
- Deliberate breaks: 8 of 8 caught in `office-server` (`src/mail/index.ts`, `src/routes/mail.ts`), 4 of 4 caught in `office-ui` (`src/screens/Mail.tsx`).
