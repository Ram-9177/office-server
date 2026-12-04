# Security note — batch 7, paper (print with a code, scan back)

4 December 2026. MacBook (macOS), Node v20.20.2, Homebrew PostgreSQL 16.10.

## What could go wrong, and what stops it

| Risk | What stops it | Proved by |
|---|---|---|
| A printed code leaks the Business, paper title, or revision number to an outsider | `newPrintCode()` generates a 20-character random opaque key; the QR payload holds only that code, never IDs, titles, or revision labels | `pdf-qr.test.ts`, `prints.test.ts` |
| An outside print shows a revision number, date stamp, or the word Final (law 7) | Download filename is `<Title>.pdf`; footer shows only reference number, date, `Page X of Y`, and QR code | `pdf-qr.test.ts`, `prints.test.ts` |
| Someone scans a QR code or opens `/prints/:id/content` or `/print-scans/:id/content` for a limited Business or Confidential paper they cannot open | Every lookup, print, attach, and content route runs through `route()` with `enterBusiness` + `maySee`, answering `404` (`There is no print with this code.`) when hidden | `prints.test.ts` |
| An admin, Chairman, or outsider prints or attaches a scan | `office.print.make` and `office.scan.attach` are held only by `staff` and `records_owner`; `admin` and `chairman` get `403`; cross-organisation calls see nothing under RLS (`404`) | `prints.test.ts`, `catalogue.test.ts` |
| A withdrawn stamped copy is printed | `POST /revisions/:id/print` refuses withdrawn revisions (`409 WITHDRAWN`) | `prints.test.ts` |
| The same signed scan is attached twice, or attached to a closed Business/Matter | `office.print_scans` has a unique `(campus_id, fingerprint)` constraint and `POST /inbox/:id/attach-scan` calls `refuseIfReadOnly` (`409 READ_ONLY`, `409 ALREADY_ATTACHED`) | `prints.test.ts` |
| A typed code disagrees with the QR code on the scanned page | `POST /inbox/:id/attach-scan` compares the decoded QR against the typed code and refuses mismatches (`409 CODE_MISMATCH`) | `prints.test.ts` |
| Print or scan records are tampered with or deleted | Both `office.prints` and `office.print_scans` have `ENABLE` + `FORCE` row-level security (`office.protect_table`) and `office.append_only` | `row-level-security.test.ts`, `roles-history-settings.test.ts`, `schema.test.ts` |
| Authenticator QR SVG runs scripts in the browser | Rendered as an `<img>` `data:image/svg+xml` URL in `Logins.tsx`, never `dangerouslySetInnerHTML` | `Logins.tsx`, `Paper.test.tsx` |

## Checked

- `npm run check` green in both repositories: **699 tests in 55 files** on `office-server` (Node v20.20.2) + fresh-database check (12 migrations, 26 tables, all in `office`); **263 tests in 12 files** on `office-ui` (across all 4 viewport sizes).
- Deliberate breaks: 11 in `office-server` (all caught after adding tests for Confidential-room print/scan isolation and per-page PDF XObject presence) and 11 in `office-ui` (all caught).
- Walked in a real browser at `1440×900` and `390×844` across Babu, Dr Iyer, Anand, and Ms Farah: filed a paper, marked Final, printed with a code, opened `/p/<code>`, attached a signed scan from Inbox with `Changed by hand` + note, verified role boundaries, and verified zero console errors and zero horizontal overflow.

## Open

- QR decoding in pure JS (`jsqr` + `pngjs` + `jpeg-js` + `pdf-lib` image stream extraction) reads clean PNG, JPEG, and PDF-embedded raster images without native binaries. Heavily skewed or photographed paper scans that need perspective correction or OCR wait for batch 13.
- Generating a printable PDF from `.docx`/`.xlsx`/`.pptx` lays out the extracted text cleanly on A4 pages; preserving full Word formatting requires a document converter if needed later.
