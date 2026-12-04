# office-server

The API of the Chairman's Office documents app: one place for every paper of every Business, with
versions, finals as stamps, registers, search across files and mail, and one API for AI tools.

It is built in the UOS framework and stack (the same as `kitchen-server`), so it can join UOS later.

## Run it on a laptop

You need Node.js 20 and PostgreSQL 16 (Docker, or the machine's own).

```
npm ci
npm run db:up        # starts the practice database and writes .env
npm run db:reset     # makes the tables and loads the made-up data
npm run auth:keys    # makes this machine's practice key pair
npm run dev          # the API, on http://localhost:3000
npm run check        # format, lint, type check, every test, and the migrations on an empty database
```

Then start `office-ui` beside it and pick a made-up person on its first page.

## Read next

- `CLAUDE.md` — the technical rules
- `docs/WHERE_WE_ARE.md` — what is built, and what waits for whom
- `docs/build-plan/00_Plan_on_one_page.md` — the order of work
- `docs/Plan_Chairmans_Office_Document_System.md` — what the app must do
