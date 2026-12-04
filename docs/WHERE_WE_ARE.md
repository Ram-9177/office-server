# Chairman's Office app — where the build stands, and how to go on

Read this at the start of every sitting. **Keep it true:** change it at the end of every step.

## 1. In one minute

- **Batches 0 to 12 are built and tested** (batches 0–6 on 3 Dec 2026; batches 7–12 on 4 Dec 2026), in both repositories.
  Batch 0 is Kitchen's foundation, copied and renamed. Batch 1: Businesses and Matters, a Business limited
  to named people, roles, history. Batch 2: the vault and its stand-in, the Inbox, fingerprints, filing.
  Batch 3: working versions, Mark Final (revision and correction), withdraw, the file card, and the clean
  copy for outside, whose name shows no revision (law 7). Batch 4: the inward and outward registers,
  where each final went, and who still holds an old one (`build-plan/B04_Registers.md`). Batch 5: search
  over titles, tags, the words inside Word, Excel, PowerPoint and text files, and the registers
  (`build-plan/B05_Search.md`). Batch 6: the office's own sign-in, with a password and an authenticator
  app's code (`build-plan/B06_Sign_in.md`). Batch 7: paper — print any stamped copy as a clean PDF with
  an opaque QR code on every page, look up a print code, attach signed scans back onto the exact stamped
  copy through the Inbox, and show the authenticator QR code (`build-plan/B07_Paper.md`). Batch 8: who
  changed what — editing sessions, Word tracked changes (`<w:ins>`/`<w:del>`), and comparing any two
  versions at paragraph level (`build-plan/B08_Changes.md`). Batch 9: mail — many mailboxes, skipping
  `Personal` folders and pre-start-date/newsletters, owner hide, deduplication, outward register auto-fill,
  and working-draft-sent-outside notices (`build-plan/B09_Mail.md`). Batch 10: Microsoft Graph
  Drive vault (`src/vault/graph.ts`) with OAuth2 token caching, upload sessions, delta recovery,
  and sync tick endpoints (`build-plan/B10_Graph_and_sync.md`). Batch 11: one door for external AI tools
  (`POST /mcp`), Confidential room blocking, Unchecked AI Library research notes & check button, Admin app
  management & kill-switch, and append-only `ai_calls` audit log (`build-plan/B11_MCP.md`). Batch 12: in-app
  AI helpers — cited "Ask the office" over non-Confidential papers/mail/registers, fingerprint-cached tag
  suggestions when filing, and Mark Final change-note drafts (`build-plan/B12_In_app_AI.md`).
- **Stand-in stays on laptops; Microsoft 365 is ready in code.** `VAULT=microsoft` now wires `microsoftGraphVaults`
  when `MS_TENANT_ID`, `MS_CLIENT_ID`, `MS_CLIENT_SECRET`, and `MS_DRIVE_ID` are set in `.env`; verified locally against
  an in-memory HTTP Graph stand-in, not yet against Sri's live tenant.
- **Next is batch 13:** PDF text extraction, OCR hook, and legacy 3-pass import & twins.

| | `office-server` | `office-ui` |
|---|---|---|
| Tests (Node 20) | 722 in 62 files, all green | 299 in 17 files, all green |
| Database | 16 migrations, 34 tables, all in `office` | — |
| The code broken on purpose | batches 1 to 7 all caught; batch 9: 8/8, batch 10: 6/6, batch 11: 5/5, batch 12: 4/4 caught | batch 4–7 all caught; batch 9: 4/4, batch 10: 2/2, batch 11: 3/3, batch 12: 3/3 caught |
| In a real browser | — | batch 7 walked at 390 and 1440 wide as Babu, Dr Iyer, Anand and Ms Farah |
| Load, 1,000 made-up people | on almost no data: the register 322 / 515 ms, search 422 / 723 ms (median / 95th) | — |

## 2. What is in each repository

Branches, `office-server`: `main` = `development` (the README only) → `feat/batch-0` → `feat/batch-1` →
`feat/batch-2` → `feat/batch-3` → `feat/batch-4` → `feat/batch-5` → `feat/batch-6` → `feat/batch-7` → `feat/batch-8` → `feat/batch-9` → `feat/batch-10` → `feat/batch-11` → **`feat/batch-12`**.
Branches, `office-ui`: `main` = `development` (the README only) → `feat/batch-3` (the shell and the
screens of batches 1 to 3, in one commit) → `feat/batch-4` → `feat/batch-5` → `feat/batch-6` → `feat/batch-7` → `feat/batch-8` → `feat/batch-9` → `feat/batch-10` → `feat/batch-11` → **`feat/batch-12`**.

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

## Known limits (say them to Sri, do not hide them)

- A clean copy has a clean **name**. It does not yet remove tracked changes, comments or author names
  **inside** a Word file. That needs a document tool, which needs Sri's yes.
- The kinds of paper are a fixed list in the code, not a setting yet.
- The vault and the database are two stores. A stop between them can leave a file nobody points at. It is
  harmless and nothing sweeps it yet.
- Sign-in: built (batch 6), authenticator QR picture added (batch 7); a pass cannot be ended early.
- Search does not read PDFs, scans, or old .doc and .xls files yet: those are found by title and tags.
  No file made by Microsoft Word itself has been tried; only files from python-docx, openpyxl and LibreOffice.
- Not built: who changed what, mail, the Microsoft vault and its sync tick, the one API for AI tools,
  OCR and the old files.
- No security note and no load numbers yet for batches 1 to 3. Batches 4 to 7 have security notes (`security-notes/`).

## 3. This machine

- Local MacBook (`macOS`), running **Node v20.20.2** and Homebrew **PostgreSQL 16.10** (`127.0.0.1:5432` with `scram-sha-256` enabled for `office_app` and `office_admin`).

## 4. How Sri wants the work done

The same as Kitchen (`kitchen-server/docs/WHERE_WE_ARE.md`, section 4): batch by batch without waiting for
a go; one branch per batch, one commit per step; tests with the code, `npm run check` green before every
commit; flows and buttons first, the look later; plain, simple English; made-up data only.
Stop and ask before: a new library or tool, a real secret, a real mailbox or Microsoft account, and any
merge, tag, release or deploy.

## 5. What waits for a person

- **Sri:** the Microsoft setup (its page ends in a handover sheet with the values this app needs);
  real test mailboxes for batch 9; an AI key for batch 12; say yes or no to the OCR tool of batch 13;
  deployment details for batch 14 (SMRU AWS).
- **Nihal, if this app is to join UOS:** the module id, and the same open questions as Kitchen's.
