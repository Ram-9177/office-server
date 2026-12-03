# Security note — batch 5, search

3 December 2026. Cloud session, Node 22, the machine's own PostgreSQL 16.

## What could go wrong, and what stops it

| Risk | What stops it | Proved by |
|---|---|---|
| Search shows, or counts, a paper the person may not open | The same reach as the lists, inside the query; the Confidential room only where it opens; deleted drafts left out | `search.test.ts`, "a person finds only what they may open" |
| A snippet leaks words of a Confidential paper | A snippet is made only for rows that passed the same filter | same |
| A line of a register leaks through search | Only Businesses where the person may see the register, and the confidential mark | "a line of the register…" (two tests) |
| What is typed runs as a database command | Every value is bound, never pasted into the command; `%` and `_` are escaped | "what is typed is never run as a command" |
| A file made to swell (a zip bomb) fills the server's memory | The reader never inflates past 30 MB an entry and 60 MB a file, whatever the zip claims | `extract.test.ts`, "never inflates past its limits" |
| A broken or locked file stops the filing | Reading never throws: the state is written down, the paper is filed | "a file that cannot be read does not stop the filing" |
| Words from a file run as a page in the browser | The screen shows a snippet as letters; only the marks become emphasis | `Search.test.tsx` in `office-ui` |
| The words outlive the file | They are read again whenever the fingerprint changes; a deleted draft is not found | "the words follow the file" |

## Checked

- 17 tests of search, 13 of the readers (5 against files made by python-docx, openpyxl, python-pptx and
  LibreOffice); `npm run check` green.
- Deliberate breaks: 17 in the server (15 caught at once, 2 after new tests; 1 left, judged to change
  nothing a real file shows) and 9 in the web app, all caught.
- The real files found a fault: openpyxl keeps words inside the cell, not in the shared list. Mended.
- Walked in a real browser as Babu, Suresh and the admin, at 1440 and 390 wide: words inside a Word
  table and header and an Excel cell were found; Suresh found nothing of the Confidential paper.
- Load, 1,000 made-up people, on **four papers**: see `WHERE_WE_ARE.md`. It says little until the
  office holds thousands (batch 14).

## Open

- **No file made by Microsoft Word itself was tried here.** The format is the same; check a few real
  ones on the laptop.
- Reading happens inside the act. A 25 MB Word file could make filing slow; with the tick of batch 10
  it should move to the background.
- Old files already in the app before this batch are read 25 at a time, at each look.
- The words are kept in the database in plain text, like the files in the vault. The backup of the
  database now holds what the papers say: it must be kept as carefully as the vault.
