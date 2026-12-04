# Batch 7 — paper: print with a code, scan back onto the copy

Built on 4 December 2026. What it is for: the plan, "Print, sign, seal and scan back".

## Libraries added

- `pdf-lib`: pure JS/TS PDF creation and page stamping (adds the QR code, reference number, date, and `Page X of Y` footer onto every page).
- `qrcode`: pure JS QR code generator (for printable PDFs and the authenticator setup QR picture in "Your sign-in").
- `jsqr`, `pngjs`, `jpeg-js`: pure JS QR decoding from PNG, JPEG, and PDF-embedded raster image streams with no native dependencies.

## What a person can do

- **Print any non-withdrawn stamped copy (`Print with a code`):** Generates a clean PDF (`<Title>.pdf`, with no revision number, date stamp, or `Final` per law 7) carrying a random opaque QR code on every page, stores the print record in `office.prints` and the PDF in Records, and downloads it.
- **Look up a printed copy (`/p/:code`):** Scanning or opening the code resolves which Business, Matter, paper, and stamped copy it came from, shows whether a newer Final exists, and lists any attached signed/received scans. Hidden (`404`) if the paper belongs to a limited Business or Confidential room the caller cannot open.
- **Scan back through the Inbox (`Attach as signed scan`):** When a PDF, PNG, or JPEG arrives in the Inbox (`POST /inbox/files` or `POST /inbox/look`), the server checks for a QR code and offers to attach it directly onto the matching stamped copy (asking whether anything was changed by hand and allowing an optional note). Filing copies the scan into Records, marks the Inbox item `filed`, and writes a history entry.
- **Authenticator QR picture:** Starting authenticator setup (`POST /me/authenticator`) now returns `qrSvg`, displayed as an image on "Your sign-in".

## Records and routes

`office.prints`, `office.print_scans` (migration `20261204080000_paper`). Both are `office.protect_table` and `office.append_only`.

| Route | Permission |
|---|---|
| `POST /revisions/:id/print` | `office.print.make` (staff, records owner) |
| `GET /revisions/:id/prints`, `GET /prints/:id/content`, `GET /prints/lookup`, `GET /print-scans/:id/content` | `office.document.view` (staff, records owner, Chairman — scoped to accessible Businesses/Confidential) |
| `POST /inbox/:id/attach-scan` | `office.scan.attach` (staff, records owner) |

## Not in this batch

- Perspective/skew correction or OCR on photographed paper scans (batch 13).
- Full Word-layout preservation when converting `.docx` to PDF (prints extracted text cleanly on A4).
