# Batch 32 — the office's own editor, part 1: text and tables (11 December 2026)

Sri: "the user should not depend on outside". A paper is written and changed in the app, and saved as a
real Word file, so versions, compare, Mark Final, the clean copy, print and search work as before.

## New libraries (Sri's yes, 11 Dec; for Nihal's review)

| Library | Where | Version | Licence | Why this one |
|---|---|---|---|---|
| `docx` | server | 9.16.2, pinned | MIT | Writes real .docx files; about 3 million downloads a week; updated 28 Nov 2026 |
| `@tiptap/*` | web app | 3.35.2, pinned | MIT | The editor; tables, lists and undo done properly; updated 7 Dec 2026 |

`npm audit`: 0 known holes in either repository. Reading Word files uses our own code (no library).

## What guards it

| Threat | Guard |
|---|---|
| Script or HTML smuggled into a paper | Nothing is stored as HTML. Every save is checked on the server against a strict list of parts (`src/editor/shape.ts`); an unknown part, mark or setting is refused before anything is written. The editor drops anything else on paste. |
| A Word file built to attack the reader (XML entities, "billion laughs", fetching a file) | Our XML reader refuses any `<!DOCTYPE>` or `<!ENTITY>`, understands only the five standard entities, and caps the number of parts. |
| A huge or deeply nested paper to tie up the server | At most 20,000 parts, 20,000 letters a piece of text, 12 levels deep, 500 rows and 30 columns a table. The zip reader keeps its own size limits. |
| Two people saving at once | A save names the version it opened; a save over a newer version is refused (`SOMEONE_SAVED`), never overwritten. |
| A stamped copy changed | Only a working paper saves; a stamped copy opens read-only. |
| Reaching a paper one may not | The same rights as the rest: the Confidential room, a limited Business, the admin and another office are refused. |
| Links to bad sites | Links are not allowed in part 1 at all. |

## Tests

- Server: the round trip both ways (headings, marks, sizes, alignment, nested lists, merged cells, the header
  row), a real Word letter, a real save captured from the editor in Chrome, every refusal, and the routes as
  each kind of person.
- Web app: the editor at four sizes; saving on top of the version opened; the server's refusal shown in its
  words; warnings for parts the editor does not show yet.
- Real browser: written, filed, reopened and changed in Chrome; pictures at 390, 820, 1366 and 1440 wide.

## Found while building, and fixed

- The editor's table cells carry an `align` setting the server's shape did not know, so the first real save
  was refused. Found only in the real browser; the captured save is now a test.
- A Word file carries the moment it was written, so "nothing changed" could never be seen from the bytes; it
  is now judged on the paper as the editor reads it.
- A table's header row came back as an ordinary row; Word's header-row mark is now read.

## Waiting for part 2 and 3

Page breaks, margins, page numbers, header and footer, the letterhead; pictures and signatures. Until then,
a Word paper with those parts opens with a plain warning before anyone saves over it.
