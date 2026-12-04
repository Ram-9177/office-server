# Security note — batch 8, who changed what

4 December 2026. MacBook (macOS), Node v20.20.2, Homebrew PostgreSQL 16.10.

## What could go wrong, and what stops it

| Risk | What stops it | Proved by |
|---|---|---|
| Someone reads tracked changes or compares versions of a limited Business or Confidential paper they cannot open | `GET /documents/:id/changes` and `GET /documents/:id/compare` run through `route()` with `enterBusiness` + `maySee`, answering `404` when hidden | `changes.test.ts` |
| An admin or Chairman starts an edit session | `POST /documents/:id/open-edit` asks for `office.document.edit` (staff and records owner only) and checks `refuseIfReadOnly` | `changes.test.ts` |
| Editing sessions are altered or erased | `office.edit_sessions` has `ENABLE` + `FORCE` row-level security (`office.protect_table`) and `office.append_only` | `row-level-security.test.ts`, `roles-history-settings.test.ts`, `schema.test.ts` |
| A huge or malformed `.docx` crashes or hangs the comparison | `readWordTrackedChanges` reads through our bounded `readZip` and catches parse errors safely; `diffParagraphs` bounds comparison length | `diff.test.ts` |

## Checked

- `npm run check` green in both `office-server` and `office-ui`, plus `break.sh` checks across `changes.ts`, `diff.ts`, and `Document.tsx` (`Changes.test.tsx`).
