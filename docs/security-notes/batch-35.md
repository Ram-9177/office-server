# Batch 35 — the editor with two sides (11 December 2026)

Sri: "2 preview - edit 2 sides at a time. With the trace have option and also where the end to end check."
His answers: both layouts (writing beside its output, and two papers both editable); the trace shows
changes on or off, who wrote each paragraph, and the full history trail; merge the editor pull requests
(server #32 to #34, web app #28 to #31) first, which was done.

## What was built

| Part | Where |
|---|---|
| The page as it will print, made from what is typed and not saved, on a letterhead if one is picked | `POST /documents/:id/editable/pdf`, `POST /inbox/written/pdf` |
| The trace: unsaved changes word by word, beside who wrote every other paragraph; "someone saved after you opened it" at once | `POST /documents/:id/editable/trace` (`src/services/trace.ts`: the preview walk with the editor as one more step) |
| The history trail: one version at a time, with what it changed, who, as which role, when and the note | `GET /documents/:id/trail?step=` |
| Three layouts (One page, Writing and output, Two papers), the choice kept in this browser | `office-ui/src/screens/TwoSides.tsx` |

No new library. The PDF is made by the server's own LibreOffice, through the same path as a print
(`outgoingFrom` in `src/routes/outgoing.ts`).

## What guards it

| Threat | Guard |
|---|---|
| Seeing or printing a paper one may not | Each route reads the paper through `enterBusiness` and `maySee`: the Confidential room and a limited Business answer "no such paper"; the admin, a person with no role and another office are refused. Tested on every route. |
| Script or HTML smuggled in through the trace or the print | Both take the same `editorDoc` shape as a save, checked on the server; anything else is refused before a file is made. |
| Using the print to tie up the server | The address ends in `/pdf`, so it is a costly call (40 a minute a person). The screen asks only after typing pauses for 1.5 s, and only when the words or the page really changed. |
| Large pictures refused, or the size limit widened for every route | The editor's larger body limit (`EDITOR_SAVES`) covers these addresses by their prefix only; other routes keep the small limit. Tested with a 270 kB picture. |
| A save made over someone else's newer version | Still refused by the save (`SOMEONE_SAVED`). The trace now says so before Save is pressed, naming who saved and when. |
| An old copy of the paper written on | Found in the walk: reopening the editor could show the copy kept from the last visit, and a save then stood on an old version and was refused. Since Batch 32 for the one-page editor too. Now the editor never keeps a copy once it closes, and opens only on a copy fetched since it opened (test: "reads the paper afresh"). |
| The trace or the trail writing anything | Neither saves a version or writes history. The trace and print are acts only because they are sent; they say `unchanged()`. Tested. |
| A colour standing alone | Unsaved words are amber and say "Not saved yet"; saved changes say Added, Changed or Removed with the name. |

## Found and fixed

- The stale copy above (a real bug, from Batch 32).
- The word diff marked "Collector" as removed and "Collector, Guntur" as added when only ", Guntur" was
  typed. Punctuation now breaks off at a word's edge; "2,20,000" and "3.5" stay whole (the existing
  amounts test caught the first try).
- Two toolbars on one page had the same element ids; each now has its own.

## Tests

- Server: 21 new (`tests/routes/two-sides.test.ts`); 1,022 in all, green. The PDF tests run where
  LibreOffice is installed and skip on GitHub's machine, as the other PDF tests do.
- Web app: 17 new at each of the four sizes (`tests/TwoSides.test.tsx`, 68 runs); 698 in all, green.
- The code broken on purpose ten ways: all ten caught (one got past at first, a second save in a row;
  it now has its test).

## The end-to-end check (real browser, real API, real database, real LibreOffice)

51 checks, from outside the repositories. 50 passed. The one console line is the deliberate 409 when the
walk saves over Suresh's newer version, which is the refusal working.

- The print appeared beside the writing. After typing ", Guntur" it updated within 10 s, held the
  unsaved words (read back with `pdftotext`), and saved nothing.
- The trace counted one unsaved change and marked the added words. It named Suresh for his line, and
  with both switches off it showed no names and no marks.
- Suresh saved meanwhile: the trace said so at once, and the save was refused in the server's words.
- The trail opened at the newest version with its note, stepped back to version 1 (by Babu), and
  played through to the newest.
- A save beside the output stayed on the page, and the trail gained the new step with its note.
- Two papers: both were written in, and the other paper saved without touching this one. This paper
  kept its unsaved words, traced them, then saved on its own. Switching layout kept the other paper open.
- At 1440, 1366, 1180, 390, 360, 820, 1024 and 1280 wide, nothing ran off the side, and every tap
  target was at least 44 px.

Timing on this machine: the trace 16 / 22 ms, a step of the trail 8 / 12 ms (median / 95th, 20 calls),
a fresh print 0.44 s.

## Left for the look pass

- Headless browsers show no PDF inside the frame. A person's Chrome, Edge or Safari does. The print
  was checked as a file.
- On the trace, a paragraph's tag sits above its words on a phone and beside them from 640 px.
