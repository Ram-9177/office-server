# Test plan for Antigravity: the whole app, flow by flow

Written on 4 December 2026, when all 15 batches were built. Use it to test everything once more before
the release. Work on `feat/batch-14` in both repositories (the newest; it holds every batch).

## Part 1. Setup on the laptop

```
cd office-server && git checkout feat/batch-14 && git pull && npm ci
npm run db:up && npm run auth:keys && npm run db:reset && npm run check
cd ../office-ui && git checkout feat/batch-14 && git pull && npm ci && npm run check
```

Both checks must be green: about **741** server tests and **315** web app tests. For OCR and old files,
install Tesseract, Poppler and LibreOffice (on Windows: `winget install UB-Mannheim.TesseractOCR`,
`winget install oschwartz10612.Poppler`, `winget install TheDocumentFoundation.LibreOffice`), or those
tests skip and say so.

## Part 2. The first message to Antigravity

```
Read AGENTS.md and every file it lists, and docs/TEST_PLAN_ANTIGRAVITY.md.
We are testing, not building. Do not change product code unless a test below fails;
if one fails, tell me first what failed and why, then fix it on a branch fix/<short-name>
cut from feat/batch-14, with a test that fails before the fix.
Run npm run check in office-server and office-ui and tell me the results.
```

## Part 3. The flows to walk in a real browser

Start both servers (`npm run dev` in each) and open http://localhost:5173. People are made up:
**Ms Farah** (admin), **Anand** (records owner), **Babu** (office staff, named for Confidential),
**Suresh** (office staff), **Kiran** (named only for the Family Business), **Dr Iyer** (Chairman).
Walk each flow at 1440 wide and at 390 (phone). Tick each line; note anything else.

Paste this to Antigravity:

```
Walk these flows in a real browser (Playwright, Chrome) at 1440 and 390 wide, as the person named.
For each line say PASS or FAIL with what you saw, and take a picture of any FAIL.
Check also: nothing runs off the side of the screen, no error in the browser console
other than the refusals the flow asks for.
```

### A. Sign-in (batch 6)
- [ ] Ms Farah → Logins → give Babu the login `babu`: a password is shown once.
- [ ] /signin as babu with a wrong password → the same "not right" sentence as for a name that does not exist.
- [ ] With the given password → "Choose your own password"; two different new passwords are refused on screen.
- [ ] Your sign-in → set up the authenticator; the six-digit code turns it on.
- [ ] Sign out; sign in again → the code is asked; a wrong code is refused; the right one works.
- [ ] Five wrong passwords → the right one is refused too, for 15 minutes.

### B. Filing (batches 1 to 3)
- [ ] Babu → Inbox → drop a Word file named `X final v3.docx`: the title offered has no "final v3".
- [ ] Type "Hostel DPR final" as the title → refused in plain words.
- [ ] File it into Sunrise University › Banking → "Open the paper" opens its card.
- [ ] Drop the same file again → refused: "already filed", saying where.
- [ ] Mark Final (a new revision) → "Final · Rev 1"; the stamped copy is listed.
- [ ] Save a new version → "changed since Rev 1"; Mark Final as a small correction on someone's word → Rev 1.1.
- [ ] "Make a clean copy for outside" → the downloaded name is the title only: no Rev, no date, no "final".
- [ ] Dr Iyer opens the same paper → can look and download; no Mark Final, no save, no delete.
- [ ] Suresh cannot see a paper filed in the Confidential room; Babu can.

### C. Registers (batch 4)
- [ ] On the card: "Record where Rev 1 went" → OUT/2026-27/0001 appears under Rev 1.
- [ ] Mark a new revision → the card says the receiver "still holds Rev 1".
- [ ] A copy that went out cannot be withdrawn.
- [ ] Register → write an inward line → IN/2026-27/0001; strike it with a reason → it stays, struck.
- [ ] Ms Farah has no Register; Dr Iyer reads it and is offered nothing to write.

### D. Search (batches 5 and 13)
- [ ] Search a word that is only inside a Word file → found, with the word marked.
- [ ] "term loan" in quotes finds only that phrase; a word with a minus is left out.
- [ ] Suresh finds nothing of a Confidential paper, not even its count.

### E. Paper: print and scan (batch 7)
- [ ] On a stamped paper → "Print with a code" → a PDF with a QR code on every page.
- [ ] The QR code's address (/p/<code>) opens the lookup, which never shows a revision for an outside copy.
- [ ] Scan the printed page back into the Inbox → it attaches to that same stamped copy.

### F. Who changed what (batch 8)
- [ ] Save v2 with one paragraph added → "Compare two versions" shows **1 added** at once, without reloading.
      (Mended on 4 December: it showed the old comparison. No screen test covers this yet: write one.)
- [ ] A Word file with tracked changes → its insertions and deletions are listed with their authors.

### G. Mail (batch 9), with the bench's made-up mailboxes only
- [ ] Mail screen lists only mail the person may read; a Personal folder is never read.
- [ ] The owner hides a mail → it is gone for the others.
- [ ] A sent mail with a final attached fills the outward register.

### H. The file store and sync (batch 10)
- [ ] Inbox → "Look in the shared account" → says what it found in plain words.
- [ ] Bench → save a file as Word would into Working → after the look, the card shows the new version.

### I. AI (batches 11 and 12)
- [ ] Ms Farah → AI doors: approve an app, switch it off → its calls stop at once.
- [ ] Through the door, only search, fetch, see and save_note exist. file_item, tag and record_submission
      are refused (removed on 4 December: AI never acts).
- [ ] A saved AI note lands in the Library, marked Unchecked.
- [ ] Ask the office → the answer cites its papers; never a Confidential one.
- [ ] Draft change note → a draft appears in the box; nothing is stamped until a person presses Mark Final.

### J. Old files and twins (batch 13)
- [ ] Put old files into `.vault` Legacy (see `tests/routes/legacy.test.ts` for how), then Anand → Old files →
      Look for old files → they are listed; a `SET/...` folder goes to the Trust.
- [ ] A scan's words are found by search; its card says they were read by OCR.
- [ ] Pick two old files → File into a Matter → filed; one with a clashing name is refused, saying why.
- [ ] Twins: keep one, put the other aside; a stamped paper is never offered to put aside.

### K. Going live (batch 14), on a spare machine or a VM only
- [ ] `npm run build` then `NODE_ENV=production npm start` with settings missing → it refuses and names them.
- [ ] `npm run office:setup -- --file deploy/office.json` (copy of the example) → prints the ids and one password.
- [ ] `npm run load:year`, then a search → under a second.

## Part 4. When everything passes

```
Write docs/test-runs/2026-12-<day>.md: each line above with PASS or FAIL and the pictures of any FAIL.
Commit it on feat/batch-14 with the hooks on and push. Then tell me in plain words what passed,
what failed, and what you fixed (each fix on its own fix/ branch with its test).
```

## Not testable on a laptop yet

- The real Microsoft 365 (needs the Microsoft setup) and real mailboxes.
- The server files in `deploy/` on a real server.
- Telugu OCR, unless `tesseract-ocr-tel` is installed.
