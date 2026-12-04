# Security note — batch 13, OCR, old files, twins; the AI door

4 December 2026. Cloud session, Node 22, PostgreSQL 16, Tesseract 5, Poppler, LibreOffice.

| Risk | What stops it | Proved by |
|---|---|---|
| A file makes a program run something else | `execFile` with no shell; only the kind of file reaches a name, and it is checked against a short list first | `tools.test.ts`, "nothing typed into a file name reaches a shell" |
| A huge or hostile file hangs the server | 25 MB limit, two minutes a program, 20 OCR pages, never inside an act, three a look | `tools.test.ts`, `legacy.test.ts` |
| A program leaves files behind | Each run in a fresh folder, removed in `finally` | by reading |
| Old program files enter the vault's papers | `.exe` and the like are never listed | `legacy.test.ts` |
| Twins merging hides a record | A record or stamped paper is never put aside; only exact twins merge; history kept | `legacy.test.ts` |
| A twin in the Confidential room is shown | The same reach and Confidential rule as search | `legacy.test.ts` |
| An outside AI acts in the office | The three acting tools are removed; a call to them is refused and logged | `mcp.test.ts` |

Checked: `npm run check` green (738 server, 315 web app). Deliberate breaks: 16 in the server (one not
caught: the "already listed" guard, which the database's unique rule on a file's vault id also enforces)
and 9 in the web app, all caught. OCR tested on real files made by Pillow, LibreOffice and Poppler.
