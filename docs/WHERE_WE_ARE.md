# Chairman's Office app — where the build stands, and how to go on

Read this at the start of every sitting. **Keep it true:** change it at the end of every step.

## 1. In one minute

- **Batches 0 to 6 are built and tested** (3 December 2026, in a cloud session), in both repositories.
  Batch 0 is Kitchen's foundation, copied and renamed. Batch 1: Businesses and Matters, a Business limited
  to named people, roles, history. Batch 2: the vault and its stand-in, the Inbox, fingerprints, filing.
  Batch 3: working versions, Mark Final (revision and correction), withdraw, the file card, and the clean
  copy for outside, whose name shows no revision (law 7). Batch 4: the inward and outward registers,
  where each final went, and who still holds an old one (`build-plan/B04_Registers.md`). Batch 5: search
  over titles, tags, the words inside Word, Excel, PowerPoint and text files, and the registers
  (`build-plan/B05_Search.md`). Batch 6: the office's own sign-in, with a password and an authenticator
  app's code (`build-plan/B06_Sign_in.md`).
- **The Microsoft side is not built.** The vault is a stand-in: a folder on this machine. `VAULT=microsoft`
  refuses to start. The real one is batch 10, after Sri's Microsoft setup. Nothing has run against a real
  Microsoft account or a real mailbox.
- **Mail is many mailboxes** (Sri, 3 December): each owner connects their own (Microsoft 365, Gmail or
  IMAP), each with its own rule. Word, Excel and PDF stay in the one shared account. It is batch 9.
- **Nothing is on GitHub.** The repositories do not exist there yet. Sri creates them, then the push.
- **From batch 7 on, Sri builds in Antigravity** (3 December). How to pick up: `docs/HANDOVER_ANTIGRAVITY.md`.
- **Next is batch 7:** paper (print with a code, scan back). Sri said yes on 3 December to the tools for PDF text, OCR, QR and cleaning
  the inside of Word files; each is still named in its batch's pull request.

| | `office-server` | `office-ui` |
|---|---|---|
| Tests (Node 22) | 686 in 53 files, all green | 243 in 11 files, all green |
| Database | 11 migrations, 24 tables, all in `office` | — |
| The code broken on purpose | batches 1 to 3: every break caught, after 4 new tests; batch 4: 16, all caught; batch 5: 17, one left as changing nothing real | batch 4: 12 and batch 5: 9, all caught; batches 1 to 3 not done |
| In a real browser | — | walked as five people, end to end, at 390 and 1440 wide; pictures kept outside the repository |
| Load, 1,000 made-up people | on almost no data: the register 322 / 515 ms, search 422 / 723 ms (median / 95th) | — |

## 2. What is in each repository

Branches, `office-server`: `main` = `development` (the README only) → `feat/batch-0` → `feat/batch-1` →
`feat/batch-2` → `feat/batch-3` → `feat/batch-4` → `feat/batch-5` → **`feat/batch-6`**.
Branches, `office-ui`: `main` = `development` (the README only) → `feat/batch-3` (the shell and the
screens of batches 1 to 3, in one commit) → `feat/batch-4` → `feat/batch-5` → **`feat/batch-6`**.

| Batch | What it built |
|---|---|
| 0 | The foundation, as in Kitchen: checks, push guard, `GET /health`, PostgreSQL 16, the two logins, migrations, seeds, the copies of people, passes (RS256 only), row-level security, the catalogue, roles for a Business, the one route wrapper, the append-only history, settings over time, the bench clock and doors, a time limit on every request, the load harness |
| 1 | Businesses (a short code that never changes) and Matters; a limited Business opens only for the people named and the Chairman, and answers "not found" to everyone else; give and end a role, never your own, never the last admin; the history screen |
| 2 | The vault behind one interface, with a stand-in; the Inbox (dropped files and files Word saved on the shared account); a fingerprint for every file, so the same file is never filed twice; filing into a room and a Matter with a title that holds no "final", "v3" or "(2)"; private arrivals |
| 3 | Versions of a working paper (uploaded, or found after Word saved); Mark Final as Rev 1, Rev 2 (a revision) or Rev 1.1 (a correction, on someone's word); the stamped copy kept in Records under a stamped name; withdraw with a reason; "changed since the stamp"; the clean copy for outside; the file card |
| 4 | The inward and outward registers, numbered per financial year (`IN/2026-27/0001`), never removed and struck with a reason; recording where a final went writes the outward line; the file card lists where each final went and flags whoever still holds an old one; a copy that has gone out cannot be withdrawn |
| 5 | Our own careful zip reader; the words of Word, Excel, PowerPoint and text files read at filing, at each new version and at each look; one search over titles, tags, words and the registers, within the person's reach, with the place the words were found; the file card says whether its words are searched |
| 6 | The office's own sign-in: logins given by the admin, a first password that must be changed, scrypt hashes, an authenticator app's code (RFC 6238, no library), five wrong tries and a rest, every try written down; Your sign-in and Logins screens |

## Known limits (say them to Sri, do not hide them)

- A clean copy has a clean **name**. It does not yet remove tracked changes, comments or author names
  **inside** a Word file. That needs a document tool, which needs Sri's yes.
- The kinds of paper are a fixed list in the code, not a setting yet.
- The vault and the database are two stores. A stop between them can leave a file nobody points at. It is
  harmless and nothing sweeps it yet.
- Sign-in: built (batch 6), but no QR picture for the authenticator yet, and a pass cannot be ended early.
- Search does not read PDFs, scans, or old .doc and .xls files yet: those are found by title and tags.
  No file made by Microsoft Word itself has been tried; only files from python-docx, openpyxl and LibreOffice.
- Not built: print and QR, who changed what, mail, the Microsoft vault
  and its sync tick, the one API for AI tools, OCR and the old files.
- No security note and no load numbers yet for batches 1 to 3. Batches 4 and 5 have both (`security-notes/`).

## 3. This machine

- The cloud session has Node 22 and 24, **no Node 20**. Every check here ran on Node 22. The code uses
  nothing newer than Node 20. Run `npm run check` once on Node 20 on the laptop.
- The database is the machine's own PostgreSQL 16 (`npm run db:up` found Docker could not be used).

## 4. How Sri wants the work done

The same as Kitchen (`kitchen-server/docs/WHERE_WE_ARE.md`, section 4): batch by batch without waiting for
a go; one branch per batch, one commit per step; tests with the code, `npm run check` green before every
commit; flows and buttons first, the look later; plain, simple English; made-up data only.
Stop and ask before: a new library or tool, a real secret, a real mailbox or Microsoft account, and any
merge, tag, release or deploy.

## 5. What waits for a person

- **Sri:** create the two private repositories on GitHub and say their names; the Microsoft setup (its page
  ends in a handover sheet with the values this app needs); say yes or no to the tools of batches 7 and 13
  (PDF text, OCR, QR, PDF stamping).
- **Nihal, if this app is to join UOS:** the module id, and the same open questions as Kitchen's.
