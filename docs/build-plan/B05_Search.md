# Batch 5 — search

Built on 3 December 2026. What it is for: the plan, "Search".

## What a person can do

- Type words in one box and find **papers** by their title, their tags (party, reference number,
  summary) and **the words inside the file**, and the **lines of the registers** that match.
- See, under a paper found by its words, the place where they were found, with the words marked.
- Put a phrase in "quotes" to find it exactly; put a minus before a word to leave it out.
- Read on each paper's file card whether the words inside it are searched.

## The rules

1. A person finds only what they may open: the Businesses within their reach, the Confidential room
   only where it opens for them, never a deleted draft. What they may not see is not counted either.
2. The words of a file are read when the paper is filed, when a version is saved, and at the next look
   after Word saved it on the shared account. Reading never stops the act: a file that cannot be read
   is written down as such, and is still found by its title.
3. Read today: Word (.docx), Excel (.xlsx), PowerPoint (.pptx) and text files. **Not read yet:** PDFs,
   scans, pictures, and the old .doc and .xls: those are found by title and tags only (batches 7 and 13).
4. Text deleted with Track Changes on is not read. Numbers in Excel cells are not read; words are.
5. A paper whose title holds the letters comes before one that only says the word inside.
6. Words are matched in any form (loan, loans) by English rules. Telugu and Hindi words are matched
   only as typed.
7. The reader of zips is our own, and careful: it never opens more than its limits (a small file that
   swells is refused), and a file larger than 25 MB is not opened for its words.

## Records

`office.document_texts` (migration `20261203140000_search`): the words of each paper, the fingerprint
of the file they were read from, and how the reading went. It is a copy: lost, it is read again.

## Routes

| Route | Permission |
|---|---|
| `GET /search?q=&businessId=&page=` | `office.search.use` (staff, records owner, Chairman) |
| `POST /inbox/look` now also reads the words of up to 25 papers whose file changed | `office.inbox.add` |

The file card (`GET /documents/:id`) carries `text: { state, chars, says }`.

## Not in this batch

- Mail in the same search (batch 9). Answers in sentences with sources, and search by meaning (batch 12).
- PDFs and scans (batches 7 and 13).
- Filters by date, kind of paper or room on the screen; the route takes only the Business.
