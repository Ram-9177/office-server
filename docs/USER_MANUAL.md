# Chairman's Office documents app — the manual

Written on 4 December 2026, for the code on `development`. Four parts:

1. **Set it up** — on a laptop, in a GitHub Codespace, and on the real server
2. **Use it** — what each person does, screen by screen
3. **Test it** — the checks, and a walk to do by hand
4. **The API** — every address, who may call it, and how the AI door works

---

## Part 1 — Set it up

### 1.1 What you need

| | Version |
|---|---|
| Node.js | 20 (22 also works) |
| PostgreSQL | 16, in Docker or installed on the machine |
| Git | any recent one. On Windows: full Git for Windows, and `git config --global core.autocrlf false` before cloning |
| For reading scans (optional) | Tesseract (with `eng` and `hin`), Poppler (`pdftotext`, `pdftoppm`), LibreOffice (`soffice`). Without them the app still runs; scans and old `.doc` files are just not read |

### 1.2 On a laptop (made-up data, no Microsoft)

```
git clone https://github.com/Ram-9177/office-server.git
git clone https://github.com/Ram-9177/office-ui.git
```

First terminal — the server:

```
cd office-server
npm ci
npm run db:up        # starts the practice database and writes .env
npm run db:reset     # makes the tables and loads the made-up data
npm run auth:keys    # makes this machine's practice key pair
npm run dev          # the API on http://localhost:3000
```

Second terminal — the web app:

```
cd office-ui
npm ci
npm run dev          # the app on http://localhost:5173
```

Open http://localhost:5173 and pick a made-up person on the first page. Files are kept in a folder
on the laptop (`VAULT=local`) instead of Microsoft 365.

If the Kitchen server is running it also uses port 3000: stop it first.

### 1.3 In a GitHub Codespace (no space on the PC)

1. On https://github.com/Ram-9177/office-server press **Code → Codespaces → Create codespace on development**.
2. In its terminal, run the server commands of 1.2.
3. Open a second terminal (**+**) and run:
   ```
   cd ..
   git clone https://github.com/Ram-9177/office-ui.git
   cd office-ui && npm ci && npm run dev
   ```
4. Open port **5173** (the pop-up, or the **Ports** tab → globe icon). Only 5173 is needed: the web app passes `/api`
   calls to the server inside the Codespace.
5. When done, stop the Codespace at github.com/codespaces so it does not use your free hours.

### 1.4 The commands

| Command | Does |
|---|---|
| `npm run db:up` / `db:down` | start / stop the practice database |
| `npm run db:migrate` | add new tables and changes |
| `npm run db:seed` | load the made-up data |
| `npm run db:reset` | empty, migrate and seed again: the same state every time |
| `npm run auth:keys` | make the practice key pair (private key never in Git) |
| `npm run dev` | start the API with live reload |
| `npm test` | all tests against the test database |
| `npm run check` | format, lint, type check, build, all tests, and migrations on an empty database |
| `npm run office:setup -- --file deploy/office.json` | set up the real office and the first admin |
| `npm run load:year` | the load measure on a year of made-up papers |

### 1.5 The settings (`.env`)

`npm run db:up` writes a practice `.env`. For the real server, fill these from `.env.example`:

| Setting | What it is |
|---|---|
| `NODE_ENV` | `production` on the server. Only `development` shows the dev page and the bench |
| `PORT` | the API's port (3000) |
| `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_APP_PASSWORD`, `DB_ADMIN_PASSWORD` | the database and its two logins |
| `AUTH_PUBLIC_KEY_PATH`, `SIGNIN_PRIVATE_KEY_PATH` | the key pair that signs and checks passes |
| `SIGNIN_PASS_MINUTES` | how long a sign-in lasts |
| `MODULE_ID` | the app's own id inside a pass |
| `OFFICE_ORG_ID`, `OFFICE_CAMPUS_ID` | printed by `office:setup` |
| `VAULT` | `local` (a folder) or `microsoft` (the shared Microsoft 365 account) |
| `VAULT_DIR` | the folder, when `VAULT=local` |
| `MS_TENANT_ID`, `MS_CLIENT_ID`, `MS_CLIENT_SECRET`, `MS_SITE_ID`, `MS_DRIVE_ID` | from Part 11 (the handover sheet) of `docs/Microsoft_setup.md` |
| `AI_PROVIDER`, `AI_API_KEY`, `AI_MODEL`, `AI_BASE_URL` | the in-app AI. Empty = the AI buttons say they are off |

No setting, key or password ever goes into Git or into a chat.

### 1.6 Microsoft 365

Do `docs/Microsoft_setup.md` in order: the site, the rooms and their tags, the locks, the folders, each PC,
the app's identity, the mailboxes, and the proof tests. Its last part is the handover sheet: the values for
the `MS_` settings above. Then set `VAULT=microsoft`.

Two rules from the start: **all Word, Excel and PDF files live in the one shared account**, and **each person
connects their own mailbox** inside the app (Mail → Connect).

### 1.7 Going live on SMRU's server

Follow `deploy/GO_LIVE.md`. In short:

1. The machine: Node 20, PostgreSQL 16, nginx, the reading programs.
2. The code from `main` (after the release), `npm ci`, `npm run build`.
3. The keys, made on the server, never copied through chat.
4. `.env` as in 1.5.
5. `npm run db:migrate`, then `office:setup` with `deploy/office.json` (real names — never in Git). It prints the first admin's password once.
6. Start with `deploy/office-server.service` and `deploy/nginx.conf`, then HTTPS with certbot.
7. Nightly backup with `deploy/backup.sh`; restore one each month to prove it works.
8. Build the web app with `VITE_API_URL=/api npm run build` and copy `dist/` to nginx.

---

## Part 2 — Use it

### 2.1 Who is who (made-up people on the laptop)

| Person | Role | What they do |
|---|---|---|
| Babu, Suresh, Meena | **Office staff** | Bring papers in, file them, write versions, record where a paper went |
| Anand | **Records owner** | Everything staff do, plus Mark Final, Businesses and Matters, Old files, twins |
| Ms Farah | **Admin** | Logins, roles, mailboxes, AI apps |
| Dr Iyer | **Chairman** | Looks at everything; clicks nothing that changes anything |
| Ravi | Records owner in **another** office | Proves that one office never sees another's papers |

Two extra trusts can be given on top of a role: **Confidential room** (opens that room) and **Chairman's mailbox**.

### 2.2 Signing in (real server)

1. The admin gives you a login with a temporary password.
2. First sign-in: choose your own password.
3. **Your sign-in → Set up authenticator**: scan the code with an authenticator app and type its 6 digits.
4. From then on: password + the 6-digit code. Five wrong tries lock the login for 15 minutes.

### 2.3 The day's work

| Task | Where | Steps |
|---|---|---|
| Bring a paper in | **Inbox** | Drop the file (or it arrives from mail or the shared account's sync). It waits in the Inbox |
| File it | **Inbox → File** | Pick the Business and the Matter, a title and tags. **Suggest tags** asks the AI for ideas (you choose) |
| Work on it | **File card → Open to edit** | Edit in Word. Each save is a working version |
| Make it final | **File card → Mark Final** (records owner) | Gives it a number and stamps it. A final never changes; a correction is a new final |
| A copy for outside | **File card → Clean copy** | A copy with a clean name and no revision number. (Comments and tracked changes inside the Word file are not removed yet) |
| Record where it went | **File card → Where it went** | To whom, how, when. Shows in the **Register** |
| Print with a code | **File card → Print** | The paper carries a code. When it comes back signed, **Inbox → Attach scan** joins the scan to that print |
| Who changed what | **File card → Changes / Compare** | Every edit session, Word's tracked changes, and a comparison of any two versions |
| Find anything | **Search** | Words inside Word, Excel, PDF and scans; tags; Business; date. **Ask the office** answers in sentences with links |
| Mail | **Mail** | Each person's own connected mailbox. File a mail into a Matter; hide a personal one. The Personal folder is never read |
| Old files | **Old files** (records owner) | Look in the Legacy library, file many at once into "Old files", merge twins (the same file twice) |
| History | **History** | Every act: who, as which role, when. Never edited |

### 2.4 The admin's screens

- **Logins**: give a login, reset a password, switch one off.
- **Roles**: give a role (and optional start/end dates), end one.
- **Mail**: see which mailboxes are connected. Only the owner connects their own.
- **AI doors**: which outside AI apps may connect, each connection, and each call they made.

### 2.5 What the AI may and may not do

- It may **search, read, look at and save a note** to the Library (marked unchecked until a person checks it).
- It **never** stamps, edits, moves, deletes or sends.
- The **Confidential room** is closed to outside AI.

---

## Part 3 — Test it

### 3.1 The automatic checks

In each repository:

```
npm run check
```

Expected on 4 December 2026: **office-server 741 tests** (65 files) and 18 migrations, **office-ui 315 tests** (18 files), all
green. GitHub runs the same checks on every pull request into `development`.

Only one test run at a time: each run wipes the test database.

### 3.2 The hand walk (about 30 minutes)

Do it at desktop width and phone width (browser → F12 → phone icon). Tick each line.

| # | As | Do | You should see |
|---|---|---|---|
| 1 | Babu | Open the app | Only staff menus: Inbox, Search, Register, Mail, History |
| 2 | Babu | Inbox: drop any Word file | It appears in the Inbox list |
| 3 | Babu | File it into Sunrise University → a Matter, add two tags | It leaves the Inbox; the file card opens |
| 4 | Babu | Open to edit, change a line, save | A new working version on the card |
| 5 | Babu | Compare the two versions | The changed line is shown |
| 6 | Babu | Look for **Mark Final** | It is not there (staff cannot) |
| 7 | Anand | Same paper → Mark Final | A number and a stamp; the version is locked |
| 8 | Anand | Clean copy | A copy whose name shows no revision or version number |
| 9 | Anand | Where it went → "Collector, by hand, today" | The line shows in the Register |
| 10 | Anand | Print | A paper with a code |
| 11 | Anand | Search a word from the paper | It is found |
| 12 | Anand | Old files → Look | Old papers listed; file two at once; merge a twin |
| 13 | Ms Farah | Logins → give a login; Roles → give "Office staff" | Both in History |
| 14 | Dr Iyer | Open every screen | He sees all, and no button that changes anything |
| 15 | Ravi | Search for the same word | Nothing from Sunrise: another office |
| 16 | Anyone | History | Every act above, with person, role and time |

Any line that fails: a screenshot and the steps, sent back for a fix on a `fix/` branch.

### 3.3 Not testable on a laptop yet

Real Microsoft 365 (the shared account and its sync), real mailboxes, and printing and scanning a real paper. They
wait for the Microsoft setup. The full plan for Antigravity is `docs/TEST_PLAN_ANTIGRAVITY.md`.

---

## Part 4 — The API

### 4.1 The rules for every call

- Base address: `http://localhost:3000` on the laptop; `/api` behind nginx on the server.
- Every call except `GET /health`, `POST /signin` and `POST /signin/first` carries `Authorization: Bearer <pass>`.
- JSON in, JSON out. A file goes up as its bytes with `Content-Type: application/octet-stream`.
- Errors: `{ "error": "<a sentence a person can read>", "code": "<SHORT_CODE>" }`.
  `401` no or bad pass (never says why), `403` not allowed, `404` not found or not yours, `409` someone else changed it first,
  `503 BUSY` the database was too slow and nothing was saved.
- Lists are paged: `?page=1&pageSize=50` (with a maximum).
- Every call that changes something writes a History row.

### 4.2 Getting a pass

```
POST /signin          { "login": "...", "password": "...", "code": "123456" }   → { "pass": "..." }
POST /signin/first    first sign-in with a temporary password: choose a new one
```

On the laptop the dev page mints a pass for a made-up person instead (only when `NODE_ENV=development`).

### 4.3 Every address

| Method | Address | Permission | Does |
|---|---|---|---|
| GET | `/health` | none | 200 when up |
| GET | `/me` | office.me.view | who am I, my roles |
| GET | `/lists` | office.me.view | the lists the screens need |
| GET | `/me/login` | office.me.view | my sign-in state |
| POST | `/me/password` | office.me.view | change my password |
| POST | `/me/authenticator`, `/me/authenticator/confirm` | office.me.view | set up the authenticator |
| GET / POST | `/logins` | office.login.manage | list / give logins |
| POST | `/logins/:id/reset`, `/logins/:id/switch` | office.login.manage | reset password / switch on or off |
| GET | `/people`, `/roles` | office.role.view | people and who holds which role |
| POST | `/roles`, `/roles/:id/end` | office.role.give | give / end a role |
| GET / POST | `/businesses` | business.view / business.manage | list / add a Business |
| PATCH | `/businesses/:id` | office.business.manage | change one |
| POST | `/businesses/:id/close`, `/reopen` | office.business.manage | close / reopen |
| GET / POST | `/businesses/:id/matters` | matter.view / matter.create | list / add Matters |
| GET / PATCH | `/matters/:id` | matter.view / matter.manage | see / change a Matter |
| POST | `/matters/:id/close`, `/reopen`, `/merge` | office.matter.manage | close, reopen, merge |
| GET | `/inbox` | office.inbox.view | what waits to be filed |
| POST | `/inbox/files` | office.inbox.add | drop a file (bytes) |
| POST | `/inbox/look` | office.inbox.add | look in the shared account for new files |
| GET | `/inbox/:id/content` | office.inbox.view | the file's bytes |
| POST | `/inbox/:id/file` | office.inbox.file | file it into a Matter |
| POST | `/inbox/:id/remove` | office.inbox.file | take it out of the Inbox |
| GET | `/matters/:id/documents` | office.document.view | papers of a Matter |
| GET | `/documents/:id` | office.document.view | the file card |
| GET | `/documents/:id/content` | office.document.view | the working file |
| POST | `/documents/:id/refile` | office.document.refile | move to another Matter |
| POST | `/documents/:id/versions` | office.document.edit | save a new working version |
| PATCH | `/documents/:id` | office.document.edit | title and tags |
| POST | `/documents/:id/open-edit` | office.document.edit | start an edit session |
| GET | `/documents/:id/changes` | office.document.view | who changed what |
| GET | `/documents/:id/compare` | office.document.view | compare two versions |
| POST | `/documents/:id/remove` | office.draft.delete | remove a draft (never a final) |
| POST | `/documents/:id/stamp` | office.document.stamp | Mark Final |
| GET | `/revisions/:id/content` | office.document.view | a final's bytes |
| POST | `/revisions/:id/withdraw` | office.revision.withdraw | withdraw a final (kept, marked) |
| POST | `/revisions/:id/copy` | office.copy.make | clean copy for outside |
| POST | `/revisions/:id/went` | office.submission.record | record where it went |
| POST | `/revisions/:id/print` | office.print.make | print with a code |
| GET | `/revisions/:id/prints` | office.document.view | its prints |
| GET | `/prints/lookup` | office.document.view | find a print by its code |
| GET | `/prints/:id/content`, `/print-scans/:id/content` | office.document.view | the print / the scan back |
| POST | `/inbox/:id/attach-scan` | office.scan.attach | join a scan to its print |
| GET / POST | `/register` | register.view / register.add | the Register |
| PATCH | `/register/:id` | office.register.add | correct a line |
| POST | `/register/:id/strike` | office.register.add | strike a line (kept, marked) |
| GET | `/search` | office.search.use | search words, tags, Business, dates |
| GET | `/mailboxes` | office.mail.view | connected mailboxes |
| POST | `/mailboxes` | office.mail.connect | connect my own mailbox |
| POST | `/mailboxes/:id/disconnect`, `/sync` | office.mail.connect | disconnect / fetch now |
| GET | `/mail`, `/mail/notices` | mail.view / register.view | mails; notices |
| POST | `/mail/:id/hide` | office.mail.hide | hide a personal mail |
| POST | `/mail/:id/file` | office.inbox.file | file a mail into a Matter |
| GET | `/sync/status` | office.inbox.view | the shared account's sync |
| POST | `/sync/tick` | office.inbox.add | sync now |
| GET | `/legacy` | office.legacy.manage | old files found |
| POST | `/legacy/look` | office.legacy.manage | look in the Legacy library |
| GET | `/twins` | office.legacy.manage | the same file twice |
| POST | `/twins/merge` | office.legacy.manage | keep one, put the other aside |
| POST | `/ai/ask` | office.search.use | ask the office in words |
| POST | `/ai/suggest-tags` | office.inbox.file | tag ideas for a paper |
| POST | `/ai/summarise-changes` | office.document.stamp | draft a change note |
| GET | `/ai/apps`, `/ai/calls` | office.ai.view | AI apps and their calls |
| POST | `/ai/apps` | office.ai.manage | allow an AI app |
| POST | `/ai/connections` | office.ai.connect | connect my AI app |
| POST | `/ai/connections/:id/switch` | office.ai.manage | switch one on or off |
| POST | `/documents/:id/check` | office.research.check | mark an AI note as checked |
| POST | `/mcp` | office.ai.connect | the AI door (below) |
| GET | `/history` | office.history.view | the history |

The exact shape of each body is the zod schema in its file under `src/routes/`.

### 4.4 The AI door (MCP)

An outside AI app (for example Claude) connects through `POST /mcp`, using JSON-RPC 2.0 with the person's pass.
Methods: `initialize`, `tools/list`, `tools/call`. Four tools, all read-only except a note:

| Tool | Does |
|---|---|
| `search` | find papers the person may see |
| `fetch` | read one paper's text |
| `see` | look at a page as an image |
| `save_note` | save a note to the Library, marked unchecked |

```
POST /mcp
Authorization: Bearer <pass>
{ "jsonrpc": "2.0", "id": 1, "method": "tools/call",
  "params": { "name": "search", "arguments": { "query": "lease renewal" } } }
```

The admin must allow the app first (AI doors). Every call is listed there. Nothing in the Confidential room is
returned, and no tool can stamp, edit, move, delete or send.

### 4.5 Trying it by hand

```
# health
curl http://localhost:3000/health

# with a pass from the dev page (laptop only)
curl -H "Authorization: Bearer $PASS" http://localhost:3000/me
curl -H "Authorization: Bearer $PASS" "http://localhost:3000/search?q=lease&page=1&pageSize=20"
curl -H "Authorization: Bearer $PASS" -H "Content-Type: application/octet-stream" \
     --data-binary @letter.docx "http://localhost:3000/inbox/files?name=letter.docx"
```
