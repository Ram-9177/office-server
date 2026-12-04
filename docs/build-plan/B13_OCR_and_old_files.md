# Batch 13 — scans read by OCR, old files, twins

Built on 4 December 2026 (in Claude Code, after batches 7 to 12 in Antigravity).

## What a person can do

- Every scan, photo and PDF filed or synced has its words read, so it is found by search. A scan's card
  says its words were read by OCR, which can misread a word.
- Old .doc, .xls and .ppt files are read too, after LibreOffice turns them into their new form.
- **Old files** (records owner): copy the old folders into the Legacy library as they are; "Look for old
  files" lists each one as a read-only paper under its Business's "Old files" Matter, searchable. Each is
  then filed properly from its card, or many at once from the Old files screen.
- **Twins**: papers with exactly the same content are listed together. The records owner keeps one and
  puts the others aside.

## The rules

1. Reading uses programs installed on the server (the plan, "OCR and conversion"): Tesseract for OCR,
   Poppler (`pdftotext`, `pdftoppm`) for PDFs, LibreOffice for old Office files. No npm library. A program
   that is missing is not used: those files are found by title and tags. The server says at start which
   programs and languages it found (English and Hindi here; Telugu if `tesseract-ocr-tel` is installed).
2. They run with no shell, in a fresh folder removed after, with a two-minute limit each. At most 20 pages
   of a scan are read.
3. A heavy file is never read inside the act that files it: the next look or sync reads it, three a time.
4. A PDF with its own text is read as it is; one with almost none (under 25 letters a page) is a scan and
   is read by OCR.
5. An old file keeps its name, even "FINAL v2": it is history. A folder named by a Business's short code
   puts its files in that Business. A program file (.exe and the like) is never brought in.
6. Twins are put aside, never deleted, with the history. A record or a paper with stamped copies is never
   put aside: keep it instead.
7. The Inbox refuses a file already filed anywhere, Legacy included, and says where it is.

## Also in this batch: the outside AI door is read-only

The door of batch 11 let an outside AI file papers, change tags and write register lines (`file_item`,
`tag`, `record_submission`). That breaks the safeguard that AI never acts, so they are removed: an outside
AI searches, reads, looks at Matters and saves unchecked notes to the Library, nothing else.
`record_submission` also stored a revision label where a revision's id belongs.

## Not in this batch

- Saving a scan back as a searchable PDF (needs OCRmyPDF on the server).
- Telugu OCR on this machine (its language file is not installed here).
- Merging two Matters that turn out to be the same was built in batch 1.
