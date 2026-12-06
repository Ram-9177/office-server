# Handover: from Claude Code to Antigravity

> **4 December 2026:** batches 7 to 12 were built in Antigravity, then 13 and 14 in Claude Code. All
> batches are built. What is left is Sri's: the pull requests, the release, and going live
> (`deploy/GO_LIVE.md`). The table of batches below is kept as it was written.

Written on 3 December 2026, at the end of batch 6. Sri builds the rest in Antigravity.

## 1. Where things stand

- **Built and tested:** batches 0 to 6 in both repositories (`office-server`, `office-ui`). See
  `WHERE_WE_ARE.md` for what each batch does. 686 server tests and 243 web app tests pass on Node 22.
- **Branches:** `main` = `development` (the README only) → `feat/batch-0` … → `feat/batch-6` in the server;
  `feat/batch-3` → … → `feat/batch-6` in the web app. The newest branch holds everything.
- **Nothing is on GitHub yet.** The code came to Sri as two `.bundle` files.
- **Nothing has touched a real Microsoft account or mailbox.** The file store is a stand-in folder.
- The page with pictures of the app: https://claude.ai/artifact/2HvAdnxyBe9GKyW2geCcXN

## 2. Setting up on the laptop (once)

1. Install **Node 20** and **PostgreSQL 16** (or Docker). On Windows, install full Git for Windows and run
   `git config --global core.autocrlf false` **before** cloning, or the format check fails on every file.
2. Make a folder, say `chairman-office`, and in it:
   `git clone office-server.bundle office-server` and `git clone office-ui.bundle office-ui`.
   In each: `git checkout feat/batch-6`.
3. Server: `cd office-server`, `npm ci`, copy `.env.example` to `.env` and fill the database lines,
   `npm run db:up`, `npm run auth:keys`, `npm run db:reset`, then `npm run check`. It must be green on
   Node 20 before any new work (it was only ever run on Node 22).
4. Web app: `cd office-ui`, `npm ci`, `npm run check`.
5. To use it: `npm run dev` in both, open http://localhost:5173, pick a made-up person. To try the real
   sign-in: as Ms Farah open Logins, give someone a login, then use "Sign in with a login".

## 3. Putting it on GitHub (Sri's act)

1. On GitHub, make two **private, empty** repositories (no README).
2. In each repository: `git remote add origin <the repository's address>`.
3. Push every branch in one go, with the hooks on, from `feat/batch-6` checked out:
   `git push origin --all`. The push guard allows it: it refuses only a push that **changes** `main` or
   `development` once they exist on GitHub, and here they are being created.
4. Make `development` the default branch. Open one pull request per batch into `development`, in order.
   The checks on GitHub start only after the batch 0 pull request (which adds the workflow) is merged.

## 4. How each batch runs in Antigravity

Open the **`office-server` folder** as the workspace for server work, and **`office-ui`** for screens:
Antigravity reads the `AGENTS.md` of the folder you open, not of folders inside it. For a batch that
touches both, open the parent folder and put `AGENTS.parent.md` (sent with this handover) there as
`AGENTS.md`.

The prompt for a batch, to paste into Antigravity:

> Read AGENTS.md and the files it lists. We are starting batch N: <name>. Cut `feat/batch-N` from
> `feat/batch-(N-1)` in both repositories. First give me a short plan: tables, routes, screens, tests,
> any library you need and why. Then wait for my yes.

And at the end of the batch:

> Run `npm run check` in both repositories. Break the code on purpose with `scripts/dev/break.sh`, one
> change at a time, and add a test for every break that is not caught. Walk the new screens in a real
> browser at 390 and 1440 wide. Write `docs/security-notes/batch-N.md` and `docs/build-plan/B0N_*.md`,
> and make `docs/WHERE_WE_ARE.md` true. Commit with the hooks on. Then tell me in plain words what was
> built, what was checked, and what waits.

## 5. The batches that are left

| Batch | What | Settled | Still to settle |
|---|---|---|---|
| 7 | Paper: print any stamped copy with a code; scan it back onto that copy | Sri said yes to a PDF and a QR library (3 Dec). Pick small, well-known ones and name them in the pull request | What the printed code holds (only an id; never the revision for outside copies) |
| 8 | Who changed what: paragraph-level changes inside Word, compare two versions | The zip reader of batch 5 (`src/text/`) already opens Word files | How to show a comparison on a phone |
| 9 | Mail: each person connects **their own** mailbox (Microsoft 365, Gmail or IMAP), each with its own rule; a mail can be hidden; mail found with papers | Sri, 3 Dec: many mailboxes; Word, Excel and PDF stay in the one shared account. A mailbox is connected only by its owner; the Personal folder is never read | Needs real test mailboxes. The outward register filling itself from sent mail |
| 10 | The real Microsoft 365 file store (Graph) and the sync every few minutes (the tick) | The vault's interface (`src/vault/index.ts`) and its tests are the contract: the Graph vault must pass the same tests as the stand-in | Needs Sri's Microsoft setup sheet. Part 9 of the Microsoft setup page still describes one shared mailbox and must be corrected |
| 11 | One door for AI tools (MCP), each person signing in as themselves | AI never stamps, edits, moves, deletes or sends; the Confidential room is closed to outside AI | — |
| 12 | AI inside the app: suggested tags, change notes, answers with sources | AI saves go to the Library as unchecked research | Needs an AI key, kept on the server only |
| 13 | Scans read by OCR; old files brought in; twins found | Sri said yes to an OCR tool (3 Dec) | Telugu and Hindi in OCR |
| 14 | The full test, the load measure on a year of data, going live (SMRU AWS) | — | Where it runs; backups of both the database and the file store |

## 6. Known limits carried forward

- Built and checked on Node 22 only. Run the checks on Node 20 first.
- A clean copy for outside has a clean **name**; tracked changes and comments inside a Word file are not
  removed yet (batch 7 or 8, with a document tool).
- Search reads Word, Excel, PowerPoint and text files only; no file made by Microsoft Word itself was tried.
- Sign-in: no QR picture for the authenticator yet (batch 7 brings a QR library); a pass cannot be
  ended early; the authenticator key is kept in the database as it is.
- Batches 1 to 3 have no security note or load numbers. The web app's batch 1 to 3 screens were never
  broken on purpose.
- The browser walks were run with Playwright from outside the repositories; their pictures are on the page
  in section 1, not in Git.
