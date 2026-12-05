# Setup in the app (Batch 16) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans. Steps use `- [ ]`.

**Goal:** the office is set up and connected to Microsoft 365 and AI from the browser; the server starts with none of it.
**Architecture:** two new tables (`instance`, `connections`), a sealing helper, a vault and an AI client that read the office's connection when used, a setup router before the pass check, admin routes, two screens.
**Tech Stack:** as the repo (Express 4, Knex, zod, Vitest; React 19, TanStack Query). No new package.
**Spec:** `docs/superpowers/specs/2026-12-05-setup-in-the-app-design.md`

## Global Constraints

- No new package. Node's `crypto` for AES-256-GCM.
- A key never leaves the server once pasted: not in a response, a log, the history or an error.
- Every route: allowed for admin; refused (403) for staff; refused for another office.
- Branch `feat/batch-16-setup-in-app` from `feat/deploy-live-and-staging`; `npm run check` green before each commit.

## Review Focus

1. A second `POST /setup` (race or replay) after the office exists: refused, nothing written.
2. A wrong or missing setup token, including in production with `SETUP_TOKEN` unset: refused.
3. Changing the client id without re-pasting the secret keeps the old secret; an empty paste never wipes it.
4. A corrupted or wrong `SETTINGS_KEY`: connection reads as "not connected", never a crash or a leak.
5. A connection switched off while a file call is in hand: next call answers "not connected yet".

### Task 1: Sealing (`src/connections/seal.ts`)
- Tests `tests/connections/seal.test.ts`: round trip; tampered text refused; wrong key refused; output never contains the plain text.
- `seal(plain: string, key: Buffer): string`, `unseal(sealed: string, key: Buffer): string | undefined`, `keyFrom(raw: string): Buffer` (base64, 32 bytes).
- Config: `SETTINGS_KEY` (production required; dev/test a fixed local key), `SETUP_TOKEN` (optional). `.env.example` lists them.

### Task 2: Tables (migration `20261205120000_setup_in_the_app.ts`)
- `office.instance` (one row: org_id, campus_id, office_name, set_up_at); grant select, insert to app; not protected (exception named in the RLS test with its reason; a test proves app cannot update or delete it).
- `office.connections` (org_id, campus_id, kind, enabled, settings jsonb, secret_sealed, secret_hint, secret_set_at, secret_expires_on, checked_at, check_ok, check_message, updated_by, stamps); unique (campus_id, kind); protected; grant select, insert, update.
- Grant insert on `shadow_campuses` to app (the setup makes the office).

### Task 3: Setup (`src/setup/routes.ts`, before the pass check)
- `GET /setup` → `{ setUp: boolean }`. `POST /setup` `{ token, organisation, office, admin: { name, login, password } }` → 201 `{ login }`.
- Tests: wrong token 403; no `SETUP_TOKEN` 403; weak password 400; twice → 409; then sign-in works with the chosen password; `GET /setup` says set up.

### Task 4: Connections (`src/connections/store.ts`, `src/routes/connections.ts`)
- `GET /connections`, `PUT /connections/microsoft`, `POST /connections/microsoft/site`, `PUT /connections/ai`, `POST /connections/:kind/switch`, `POST /connections/:kind/test`.
- Tests: admin only; secret never in any answer or history row; secret kept when not re-pasted; sealed in the table; switch and test recorded.

### Task 5: Use them
- Vault: `connectedVaults(db, key)` — reads the office's Microsoft row per site, a minute's cache cleared on change; off → `VaultError('AWAY')`.
- AI: `runtimeAiClient` reads the office's AI row (env still wins).
- Sign-in: the office comes from `instance` when the env does not name it; not set up → 503 with a sentence.
- `index.ts`: production starts without `MS_*`, `AI_*`, `OFFICE_*`.

### Task 6: Screens (office-ui)
- `/setup` page; Admin → Connections with two cards (paste, switch, test, status, expiry warning).
- Tests at the four sizes: shows the hint never the key; staff sees no Connections menu; setup page states.

### Task 7: Deploy scripts and docs
- `first-install.sh` writes `SETTINGS_KEY` and `SETUP_TOKEN`, enables the service; GO_LIVE and WHERE_WE_ARE updated; batch security note.
