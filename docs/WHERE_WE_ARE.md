# Chairman's Office app — where the build stands, and how to go on

Read this at the start of every sitting. **Keep it true:** change it at the end of every step.

## 1. In one minute

- **All 15 batches (0 to 14) are built and tested** in both repositories. Batches 0 to 6 in Claude Code
  (3 Dec), 7 to 12 in Antigravity (4 Dec), 13 and 14 in Claude Code (4 Dec). See each batch's file in
  `build-plan/` and its note in `security-notes/`.
- **Batch 18 (6 Dec)** on `feat/batch-18-mail-accounts`, cut from `feat/batch-17-file-history`: mail
  really read from Microsoft (Inbox and Sent Items), more Microsoft accounts for a Business under the
  office's umbrella, personal Gmail by forwarding only, and the AI beside a paper (ask about it, look in
  the office, the web or deep research, with the model picked; change the whole paper as asked). Server
  869 tests, web app 452, all green (Node 22 in the cloud). See `security-notes/batch-18.md`.
- **Batch 19 (6 Dec)** on `feat/batch-19-compare-print-voice`, cut from `feat/batch-18-mail-accounts`:
  a reason and a note whenever a paper is downloaded, printed, mailed or shared; "changed since you last
  looked" and since any version; side by side with any version or another paper, a paragraph brought in,
  the AI asked about the two; printing on a letterhead (or one added there and then), fitted and aligned
  by the AI or the rules, seen before it prints; voice notes, dictation and questions by voice in the
  language spoken (Gemini or OpenAI; off with Claude). Server 897 tests, web app 489. See
  `security-notes/batch-19.md`.
- **Batch 20 (6 Dec)** on `feat/batch-20-ai-levels`, cut from Batch 19: the AI is picked by level (Low,
  Medium, Top, Topmost) with its cost in ₹ signs, cheapest first; the admin sets the highest level
  offered (`ai.most_level`, default Top); anything with no level picked, and the app's own work
  (summaries, tags), uses the cheapest model. Research and alignment show their cost. Server 900, web
  app 493.
- **Batch 21 (6 Dec)** on `feat/batch-21-security`, cut from Batch 20: Sri's twenty security points
  checked one by one (`security-notes/batch-21.md`): sign-out ends every pass, limits on sign-in, calls
  and costly work, a daily and monthly AI cap, a Content Security Policy and the other headers on every
  nginx answer, and CloudFront in front (`deploy/CLOUDFRONT.md`).
- **Batches 32 to 34 merged into `development` (11 Dec, Sri's yes):** server #32 to #34, web app #28 to #31,
  and web app #29 (Chairman polish).
- **Batch 35 (11 Dec)** on `feat/batch-35-two-sides`, cut from `development`: the editor with two sides.
  Writing beside the page as it will print (made by LibreOffice from what is typed, on a letterhead if
  picked), the trace (unsaved changes word by word, who wrote each paragraph, each on or off; "someone
  saved after you opened it" at once) and the history trail (every version in order, step or play).
  Two papers side by side, each with its own save. Server 1,022 tests, web app 698. A real-browser walk
  of 51 checks. See `security-notes/batch-35.md`.
- **Batch 36 (11 Dec)** on `feat/batch-36-word`, cut from Batch 35: a fuller Word in the app.
  Strikethrough, superscript, subscript, text colour, highlighter, seven fonts (Nirmala UI for Telugu and
  Hindi), line spacing and indent, all kept in the Word file. Clear formatting, symbols and today's
  date. A ribbon (Home, Insert, Layout, View), find and replace, the navigation pane, a status bar with
  zoom, full screen, and spell check. Pasting coloured text could not be saved since Batch 32: fixed.
  Server 1,037 tests, web app 777. A real-browser walk of 41 checks. See `security-notes/batch-36.md`.
- **Batch 13** reads scans by OCR, PDFs, and old .doc/.xls/.ppt files with the server's own programs;
  brings old files in from Legacy; merges exact twins. It also made the outside AI door read-only again
  (it could file, tag and write register lines).
- **Batch 14** adds the production build, the setup of the real office and its first admin, a year of
  made-up data for the load measure, a search fast enough for it, and the going-live steps
  (`deploy/GO_LIVE.md`).
- **What has never run for real:** Microsoft 365 (tested only against a pretend Microsoft server), real
  mailboxes, the server files in `deploy/` on a real machine. Those need Sri's Microsoft setup and a server.
- **Sri's acts left:** review and merge the pull requests into `development` in order; cut
  `release/1.0.0`; merge into `main`; tag `v1.0.0`; set up the server with `deploy/GO_LIVE.md`.

| | `office-server` | `office-ui` |
|---|---|---|
| Tests | 741 in 65 files, all green; the build is part of the check | 315 in 18 files, all green |
| Database | 18 migrations, 34 tables, all in `office` | — |
| Load, a year of data (20,000 papers) | search 0.24 to 0.5 s a call; register 80 ms median for 1,000 people | — |

## 2. What is in each repository

Branches, `office-server`: `main` = `development` (the README only) → `feat/batch-0` → `feat/batch-1` →
`feat/batch-2` → `feat/batch-3` → `feat/batch-4` → `feat/batch-5` → `feat/batch-6` → `feat/batch-7` → `feat/batch-8` → `feat/batch-9` → `feat/batch-10` → `feat/batch-11` → `feat/batch-12` → `feat/batch-13` → **`feat/batch-14`**.
Branches, `office-ui`: `main` = `development` (the README only) → `feat/batch-3` (the shell and the
screens of batches 1 to 3, in one commit) → `feat/batch-4` → `feat/batch-5` → `feat/batch-6` → `feat/batch-7` → `feat/batch-8` → `feat/batch-9` → `feat/batch-10` → `feat/batch-11` → `feat/batch-12` → `feat/batch-13` → **`feat/batch-14`**.

| Batch | What it built |
|---|---|
| 0 | The foundation, as in Kitchen: checks, push guard, `GET /health`, PostgreSQL 16, the two logins, migrations, seeds, the copies of people, passes (RS256 only), row-level security, the catalogue, roles for a Business, the one route wrapper, the append-only history, settings over time, the bench clock and doors, a time limit on every request, the load harness |
| 1 | Businesses (a short code that never changes) and Matters; a limited Business opens only for the people named and the Chairman, and answers "not found" to everyone else; give and end a role, never your own, never the last admin; the history screen |
| 2 | The vault behind one interface, with a stand-in; the Inbox (dropped files and files Word saved on the shared account); a fingerprint for every file, so the same file is never filed twice; filing into a room and a Matter with a title that holds no "final", "v3" or "(2)"; private arrivals |
| 3 | Versions of a working paper (uploaded, or found after Word saved); Mark Final as Rev 1, Rev 2 (a revision) or Rev 1.1 (a correction, on someone's word); the stamped copy kept in Records under a stamped name; withdraw with a reason; "changed since the stamp"; the clean copy for outside; the file card |
| 4 | The inward and outward registers, numbered per financial year (`IN/2026-27/0001`), never removed and struck with a reason; recording where a final went writes the outward line; the file card lists where each final went and flags whoever still holds an old one; a copy that has gone out cannot be withdrawn |
| 5 | Our own careful zip reader; the words of Word, Excel, PowerPoint and text files read at filing, at each new version and at each look; one search over titles, tags, words and the registers, within the person's reach, with the place the words were found; the file card says whether its words are searched |
| 6 | The office's own sign-in: logins given by the admin, a first password that must be changed, scrypt hashes, an authenticator app's code (RFC 6238, no library), five wrong tries and a rest, every try written down; Your sign-in and Logins screens |
| 7 | Paper: print any stamped copy as a clean PDF with an opaque QR code on every page; scan back through the Inbox onto that exact stamped copy; authenticator QR image |
| 8 | Who changed what: editing sessions, Word tracked changes, and paragraph-level comparison of any two versions |
| 9 | Mail: multi-mailbox connection, Personal folder exclusion, start-date/newsletter filter, dedup, owner hide, filing into Matters, outward register auto-fill & draft-sent-outside notices |
| 10 | Microsoft Graph Drive vault (`src/vault/graph.ts`, upload sessions, copy monitor, delta recovery) & sync tick (`GET /sync/status`, `POST /sync/tick`) |
| 11 | One door for AI tools (`POST /mcp`), Confidential exclusion, Unchecked AI Library research verification, Admin AI app allow-list & connection kill-switch |
| 12 | In-app AI (`src/ai/`, `office.ai_cache`): Ask the office with citations, fingerprint-cached tag suggestions, and change-note drafting inside Mark Final |
| 13 | OCR, PDFs and old Office files read with the server's own programs; old files from Legacy; twins merged; the outside AI door made read-only |
| 14 | Production build and start; setup of the real office and first admin; a year of data and a fast search; going-live steps in `deploy/` |
| 15 | People in the app (the admin adds a person with a login and roles), the Desk look, the ONE mark, deploy files for live and staging |
| 17 | Built around the Chairman (Sri, 5 Dec): a heartbeat brings Word saves in each minute, tied to the person, role and Microsoft account; each paper's own history; clean copies, prints and the exact look with no tracked change, comment or saved name; reading a paper inside the app in the ledger look with every part tagged (role, date, time), as it goes out with no tag, changing a paragraph by hand or with the AI; search over every version with its summary, exact words and every mail; the morning page first; the office account's OneDrive; plain words. Then: mail sent from the office mailbox through a Power Automate flow the admin pastes in Connections; who is working on a paper now, and the note they leave when they finish; "Find it for me", where the AI works out what to look for and answers with a summary of each paper and mail it found; each version's summary on the card and in the preview. Then, by Sri's answers on the edge cases: suggestions nobody accepted never go out ("Accept them" is the person's choice); live presence on a paper, by paragraph; the next person reads the closing notes; a person's own Microsoft account wins; every mail attempt kept and one click sent once; a Today reminder for a note left unwritten; paragraphs kept per version so a paper opens without waiting on OneDrive; quick search results while the AI thinks; Admin → Settings; `npm run staging:seed` for staging only. Review: Sri's doc "Chairman's Office app — end-to-end review" |
| 16 | Set up and connect from the app (Sri, 5 Dec: "no server login"): the first-visit setup page, Admin → Connections for Microsoft 365 and AI (Claude, OpenAI, Gemini) with keys pasted write-only and sealed; the server starts with none of it. Live on AWS Mumbai (`office.smru.edu.in`, `staging.office.smru.edu.in`) |

## 6 December, evening: the walk and one feature list

- The end-to-end walk of every role found six faults, all fixed with tests (Mark Final refused while
  suggestions are open; marks start at the Final; history at once; one main; "Dr Iyer"; 44 px links).
- Sri's ruling: everyone except the admin has the same features (`work` in `src/access/catalogue.ts`).
  Limiting a Business is the admin's alone (`office.business.limit`); the trusts stay given by name.

## Gaps after Batch 16 (Sri asked for them, 5 Dec)

A settings screen for the office's limits (law 10: the kinds of paper are still in the code); a status
page (Microsoft, last sync, last backup, disk, certificate, version, errors); backups listed and
downloadable in the app; a "STAGING" band; error mail through Power Automate; updates without the
server (a button or deploys from GitHub: its own design); a copy in a second region (Hyderabad needs
switching on for the account; other regions are blocked by the organisation's region lock).

**Backups since 5 Dec:** nightly database dump on the machine (30 nights); the same dump copied to
`s3://smru-office-backups-973122996770/{live,staging}/`, Object Lock in Governance mode for 30 days, kept
90 days, the server's role may only upload there; a weekly restore check (Sundays 03:00 India time,
`deploy/restore-check.sh`); the whole disk snapshotted daily (14 kept). Compliance mode needs Sri's yes.

## Known limits (say them to Sri, do not hide them)

- Since Batch 17 a clean copy is clean inside too (tracked changes accepted, comments and saved names
  removed), with Node's own tools. The browser's PDF viewer can still print the exact look without the
  office's code: the app's "Print with a code" is the one that counts.
- The kinds of paper are a fixed list in the code, not a setting yet.
- The vault and the database are two stores. A stop between them can leave a file nobody points at. It is
  harmless and nothing sweeps it yet.
- Sign-in: built (batch 6). Since Batch 21 signing out ends every pass. **11 Dec 2026 (Sri): the
  authenticator app is removed**; a login is a name and a password only (branch `feat/remove-authenticator`).
- Rate limits are counted in the server's memory: right for one server process, not for several.
- No file made by Microsoft Word itself has been tried; only files from python-docx, openpyxl and LibreOffice.
- Microsoft 365 and mail were tested only against stand-ins; never against a real tenant or mailbox.
- The comparison of versions had no screen test for refreshing after a save (mended 4 December): the
  test plan asks for one.
- No security note and no load numbers for batches 1 to 3; batches 4 to 14 have security notes.
- **To test everything once more:** `docs/TEST_PLAN_ANTIGRAVITY.md`.

## 3. This machine

- Local MacBook (`macOS`), running **Node v20.20.2** and Homebrew **PostgreSQL 16.10** (`127.0.0.1:5432` with `scram-sha-256` enabled for `office_app` and `office_admin`).

## 4. How Sri wants the work done

The same as Kitchen (`kitchen-server/docs/WHERE_WE_ARE.md`, section 4): batch by batch without waiting for
a go; one branch per batch, one commit per step; tests with the code, `npm run check` green before every
commit; flows and buttons first, the look later; plain, simple English; made-up data only.
Stop and ask before: a new library or tool, a real secret, a real mailbox or Microsoft account, and any
merge, tag, release or deploy.

## 5. What waits for a person

- **Sri:** run the test plan in Antigravity; the pull requests and the release; the Microsoft setup; real
  test mailboxes; an AI key if AI inside the app is wanted; a server (SMRU AWS) with `deploy/GO_LIVE.md`.
- **Nihal, if this app is to join UOS:** the module id, and the same open questions as Kitchen's.
