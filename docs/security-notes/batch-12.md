# Security note — batch 12, in-app AI helpers

4 December 2026. MacBook (macOS), Node v20.20.2, Homebrew PostgreSQL 16.10.

## What could go wrong, and what stops it

| Risk | What stops it | Proved by |
|---|---|---|
| Confidential room papers leak into AI Q&A or change summaries | `POST /ai/ask` excludes `documents.room = 'confidential'` and `register_entries.confidential = true`; `POST /ai/summarise-changes` refuses Confidential papers with `404`; `POST /ai/suggest-tags` checks `withinSight` on waiting arrivals | `ai.test.ts` |
| AI invents unknown document types or moves files across inaccessible Businesses | `suggestTags` validates `docType` against `DOC_TYPE_KEYS` and constrains `businessId`/`matterId` strictly to `withinReach` open rows; the user confirms before saving | `ai.test.ts`, `src/ai/index.ts` |
| External AI API keys leak to the browser or Git | `AI_API_KEY` is read strictly on the server via `Secret`, listed blank in `.env.example`, and bearer headers live in `src/auth/external.ts` | `env-files.test.ts`, `tests/auth/app.test.ts` |
| AI cache data leaks across organisations/campuses | `office.ai_cache` enforces `office.protect_table` (`ENABLE` + `FORCE` RLS) | `row-level-security.test.ts`, `schema.test.ts` |

## Checked

- `office-server`: 62 test files / 722 tests + `check:fresh-db` (16 migrations, 34 tables).
- `office-ui`: 17 test files / 299 tests (`AiInApp.test.tsx` at both 390 and 1440px).
- Deliberate breaks: 4 of 4 caught in `office-server`, 3 of 3 caught in `office-ui`.
