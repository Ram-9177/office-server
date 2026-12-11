# office-server — the Chairman's Office API

The API of the Chairman's Office documents app. It is built in the UOS framework and stack, the same as
`kitchen-server` (Nihal's build guide), so it can join UOS later without a rewrite. It runs on its own today.

What to build: `docs/Plan_Chairmans_Office_Document_System.md` (the plan Sri agreed on 2 and 3 December 2026).
Order of work: `docs/build-plan/00_Plan_on_one_page.md`. Where the build stands: `docs/WHERE_WE_ARE.md`.

@docs/WORKSPACE_RULES.md
@docs/WHERE_WE_ARE.md

## Stack — use only these; ask Sri (and Nihal) before adding anything else

- Node.js 20 LTS, npm with the lockfile committed; TypeScript 5 in strict mode
- ESLint 9 + Prettier 3, with Husky running format and lint before each commit
- Express 4 · PostgreSQL 16 (`docker-compose.yml` in this repo) · Knex 3 with the `pg` driver
- zod for every input · jsonwebtoken (RS256 only) for passes · dotenv (`.env` local, never committed)
- Vitest + supertest against a real test database · nodemon + ts-node for the dev server · autocannon for load
- `docx` (Word files written by the office's own editor; Sri's yes, 11 Dec 2026, for Nihal's review)
- Node's own modules for the rest: `crypto` (fingerprints, passwords, tokens), `zlib` (reading Word and
  Excel files), `fetch` (Microsoft Graph, mail, AI). No new package without a yes.

## Folder layout — keep `auth/` and `access/` separate

```
src/
  index.ts      starts the server
  app.ts        builds the Express app (tests use it without a port)
  config.ts     reads and checks env with zod; refuses to start if something is missing
  auth/         everything about passes, and only that
  access/       permission catalogue, roles, permission checks
  db/           knex.ts (app and admin connections), migrations/, seeds/
  http/         the one route wrapper, input checks, errors, one transaction per request
  routes/       one file per area; thin
  services/     the logic
  vault/        where files live: the one Microsoft 365 account, behind one interface, with a stand-in
  doors/        messages to and from neighbours (inbox, outbox), each with its zod shape
  dev/          the dev sign-in stand-in and the test bench; never ships
  clock.ts      the one source of "now" (the bench clock can move it in dev and tests)
tests/
docs/
```

## The pass (sign-in)

- Every call except `GET /health` carries `Authorization: Bearer <pass>`.
- The pass is a JWT signed with RS256: `sub` (person id), `org_id`, `campus_id` (the office), `campus_scope`,
  `allowed_campuses`, `module_id` (must equal `office`), `token_type` (`scoped`), `iat`, `exp`.
- `auth/` accepts only RS256, checks the signature against `AUTH_PUBLIC_KEY_PATH`, `exp` and `module_id`.
  A missing, expired or wrong pass gets `401` and never says which check failed.
- Nothing outside `auth/` reads the token. The role an act is done as comes in the header `x-office-role`.
- Development: `npm run auth:keys` makes a practice key pair; the dev page mints passes for made-up people.
- The office's own sign-in (each person's login and password) is a separate part, built in its own batch.
  It only mints the same pass, so UOS's sign-in can replace it later.

## Data and row-level security

- One schema: every table is in `office`. Knex keeps its migrations table there too. Nothing in `public`.
- Every business table has `org_id` and `campus_id` (both `uuid not null`), `created_at`, `updated_at`, a UUID key.
- Two logins: `office_admin` owns the tables and runs migrations; `office_app` is what the API uses.
- Row-level security on every table, `ENABLE` and `FORCE`, through `office.protect_table`.
- One transaction per request, with `SET LOCAL` of the pass's values. If anything fails, everything rolls back.
- People and structure are read-only copies: `shadow_users`, `shadow_campuses`, `shadow_departments`.
- **Files are never stored in the database.** They live in the vault. The database keeps what describes them.

## Permissions

- A catalogue in code (`access/`): `office.<thing>.<action>`, and the roles that bundle them:
  office staff, records owner, admin, Chairman, and two trusts given by name (the Confidential room, the
  Chairman's mailbox). The full list is section 3 of the build plan.
- `office.user_roles` holds who has which role, for the whole office or for one Business (`business_id`).
- A Business can be limited to named people. A role for the whole office does not reach it; only a role
  that names that Business does (`Place.limited`).
- A check on every route. Code never checks a role's name. Lists return only what the person may see.

## API habits

- JSON in, JSON out. Errors: `{ "error": "<a sentence a person can read>", "code": "<SHORT_CODE>" }`.
- Every input checked with zod, including ids in the URL. Every list is paged.
- Anything two people might do at once uses a row lock or a guarded update, and checks how many rows changed.
- A file comes in as raw bytes on its own routes, with its own size limit. Everything else is small JSON.
- Logs never contain passes, passwords, file contents or personal data.

## The office's own rules on top

- **History:** every act writes an append-only history row (who, role used, Business, time, what changed).
- **Settings:** every number or limit a rule uses lives in the settings table with its history, never in code.
- **Time:** every time rule reads `clock.ts`. Store moments as `timestamptz`; show them in India time.
- **The vault:** all file calls go through `src/vault/`. The stand-in keeps files in a local folder for
  development and tests, and is refused in production. The Microsoft Graph vault uses the values of the
  handover sheet (the Microsoft setup page).
- **Fingerprints:** every file is known by its SHA-256. The same file is never filed twice.
- **No revision outside:** nothing made for outside the office (a clean copy, a print, a file name on a
  sent copy) shows a revision or version number.

## Commands

| Command | Does |
|---|---|
| `npm run db:up` / `db:down` | start / stop the practice database |
| `npm run db:migrate` | run new migrations as `office_admin` |
| `npm run db:seed` | load the made-up seed data |
| `npm run db:reset` | empty, migrate and seed again: the same state every time |
| `npm run auth:keys` | make the practice key pair for this machine |
| `npm run dev` | start the API with nodemon |
| `npm test` | run all tests against the test database |
| `npm run check` | format, lint, type check, all tests, and all migrations on a brand-new empty database |

## Tests

- Vitest + supertest, against a real test database that is wiped for each run.
- For every route: allowed for the right role; refused for another role; refused in a Business the person is
  not named for; refused for a pass from another organisation or office.
- The worked examples of the plan are tests, with the plan's exact names and numbers.

## Git

- `main`, `development` and `release/x.y.z` stay. Never commit or push straight to them.
- One branch per batch, `feat/batch-<n>`, cut from the batch before; one commit per step; pull requests into
  `development`.
- Husky guards the commit and the push. Never use `--no-verify`. Never force-push.
- Migrations: only add new ones. No secrets in Git.
