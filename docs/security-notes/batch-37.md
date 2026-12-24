# Batch 37 — search at real size, OneDrive at 300 GB, and the Assistant (23 December 2026)

Sri: "the biggest concern is search retrieval: whenever a search happens, related stuff should come
within 15 seconds"; "300 GB in a 1 TB OneDrive, pulled and uploaded via the app"; "AWS and the AI
together 4–5k a month"; "they use full Claude here only, instead of the Claude app".

## What was built

| Part | What it does |
|---|---|
| Search at real size | 80,000 made-up papers (`npm run load:real`), timed with `npm run load:search`. Word indexes now answer under row-level security; one list of matches; whole lists joined; words weighed only up to 3,000 matches; snippets for the page only |
| Find it for me, Ask the office, the outside AI door | The same lookups, and the best matches rather than the newest |
| Reading files | By time each minute (`files.read_seconds`, default 30); a version takes the words its paper already read from the same file |
| Microsoft's own search | While files wait to be read: asked for 3 s at most, ids only, only items under the office's folder |
| `GET /files/reading` | The admin's: files read, waiting, without words, too big; the pace; OneDrive's space |
| The Assistant | Each person's own chats; follow-ups; office papers and own files or photos added; Low by default; each answer's cost; the office's month against `assistant.monthly_rupees` |

## Measured

| | Before | After |
|---|---|---|
| 20 everyday searches on 80,000 papers, cold and warm | 38 of 40 ran out of their 5 s | median 0.59 s, slowest 2.11 s |
| The same as exact words | — | median 1.28 s, slowest 2.82 s |
| A word in no paper | 5 s, refused | 0.10 s |

On this 2-core machine with PostgreSQL's default memory (128 MB shared buffers): the live t4g.small has
2 GB and the same defaults, so these are the numbers to expect there, not better ones.

## What guards it

| Threat | Guard |
|---|---|
| Marking the word match leak-proof lets a row-level policy leak | `ts_match_vq` returns only true or false and raises no error that depends on what a row holds, so it tells a person nothing a policy hides. It is the one function marked; the policies are unchanged. A test proves that under row security the index is used, and fails when the mark is missing. |
| A database without the mark, so search is slow again | `db:up`, the test database, the fresh check, `server-setup.sh` and every `update.sh` set it. The server warns at start when it is missing. |
| Search's own shortcut (`enable_nestloop off`) reaching other work | `set local`: it ends with the request's transaction. |
| Microsoft's search as a way round the office's rules | Only ids come back; each is matched to a paper through the same reach, room and Confidential checks as every other match. Items outside the office's folder are dropped. Asked only while papers wait to be read, 3 s at most. |
| An Assistant chat read by someone else | Every route asks for the owner: anyone else, the Chairman and the admin included, is told there is no such chat. The admin has no Assistant permission (she runs the system and does not read the papers). |
| A paper sent to the AI company that the person may not open, or a Confidential one | A paper is added only after the same Business, room and Confidential checks as opening it; one not theirs is "no such paper". A Confidential paper is refused unless the admin set `ai.confidential`, as for voice and summaries. Tested: nothing is sent when refused. |
| A file kept in the database | Only the words read from it are kept (as for a paper's words); the file itself never. |
| The AI acting | It only answers. "Make this a Word paper" opens the office's editor with the answer; nothing is saved until the person saves. |
| The bill running away | Low by default; each answer's cost from the company's own token count; the month stops at the budget with the server's own words; the daily and monthly use counts still apply. Set a spending limit in the Anthropic console too. |
| What was asked, in the history | The history keeps that the Assistant was asked, the level, the cost and how many things were added: never the question or the answer. Tested. |
| An answer run as code in the page | Answers are read into headings, lists and paragraphs and shown as text; nothing is ever put in as HTML. |

## Found and fixed in the browser walk (four sizes)

- After the first answer the page stopped working in Chrome: the scroll effect returned what scrolling
  answered (a promise), and React took it for a clean-up. Mended; a test plays such a browser.
- A second `main` beside the shell's. Mended; tested.
- On a phone the page ran 57 px off the side, and the chat list pushed the question box down. Mended.

## Known limits

- A photo is read for its words (OCR), not looked at as a picture: handwriting and drawings are not
  understood. Sending pictures to the AI would mean keeping them, and files live only in the vault.
- The cost of models other than Claude's four is counted at the dearest of their level, on the high side.
- The first reading of 300 GB takes days on the small server; until a file is read, search finds it by
  its name, its tags and Microsoft's own search.
- The made-up words of the load test are spread more evenly than real writing, so real searches will
  mostly match fewer papers and be quicker.
