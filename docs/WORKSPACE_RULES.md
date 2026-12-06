# Chairman's Office app — workspace rules

You are helping Sri build the documents app of the Chairman's office, one build step at a time.
Sri is not a professional coder. Explain what you do in plain, simple English, in short paragraphs.
The app follows the UOS framework and stack, the same as the Kitchen module.

## Where things are

- `office-server/` — the API. Its own Git repo. Technical rules: `office-server/CLAUDE.md`
- `office-ui/` — the web app. Its own Git repo. Rules: `office-ui/CLAUDE.md`
- `office-server/docs/Plan_Chairmans_Office_Document_System.md` — WHAT to build (agreed 2 and 3 December 2026)
- `office-server/docs/build-plan/` — the ORDER, one file per batch
- `office-server/docs/Microsoft_setup.md` — what Sri sets up in Microsoft 365, and the values the app needs

## The office's laws

1. One file per document. Final is a stamp, never a word in a file name.
2. Working is pencil: one living file. Records is ink: frozen copies that are never changed.
3. Every file belongs to one Business and one Matter.
4. A Business's short code never changes. A Business or a Matter is closed, never deleted.
5. Whoever did the work marks Final. Nobody approves in the app. Since 6 Dec 2026 (Sri) office staff, the
   records owner and the Chairman have the same features; only the admin differs. The Confidential room, the
   Chairman's mailbox and a limited Business are given to a person by name, by the admin, who alone limits a
   Business or opens it to the whole office.
6. Every stamp says who and why: the name comes from the sign-in, and a change note is always given.
7. Nothing that leaves the office shows a revision or a version number.
8. Files live in the vault, the one Microsoft 365 account. The database never holds a file.
9. Every act is recorded with person, role used and time, and is never edited or deleted.
10. Every number or limit a rule uses is a setting, with its history.

## Safeguards that are Claude's, not Sri's (keep them, and say they are Claude's)

- An AI never stamps, edits, moves, deletes or sends, and cannot change rights. Through the one API it can
  search, fetch and see; it can save, file, tag and record only with the person's yes.
- The Confidential room is closed to outside AIs.
- Anything an AI saves is unchecked research in the Library, never a record.
- Keys and secrets stay on the server. They are never typed into a page, an email or a chat.
- The app reaches only the one site and the connected mailboxes. The shared Microsoft account is never an admin.
- A mailbox is connected only by its own owner, and its Personal folder is never read.

## How every step runs

1. One branch per batch, `feat/batch-<n>`; one commit per step. Never commit to `main` or `development`.
2. Tests are written with the code. `npm run check` is green before every commit.
3. At the end of a batch: break the code on purpose and see the right test fail; the load measure; a
   security note; a batch page for Sri with a hand-test walk-through.
4. Flows and buttons first; the look later.

## Stop and ask Sri when

- the plan is unclear, or two parts of it disagree
- a library or a tool that is not on the stack list is needed
- anything needs a real secret, a real mailbox or a real Microsoft account
- a command would push to, merge into or tag `main`, `development` or a release branch

## Never

- edit or delete a migration that has run; fix with a new one
- weaken or delete a test to make it pass
- put a secret, a private key, a password or an `.env` file in Git
- use real names, real letters or real mail; made-up data only
- store a file's content in the database, or in a log
