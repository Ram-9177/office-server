# Batch 17 — every paper's own history, clean copies, the reading desk, search for the Chairman: security note

Sri's asks, 5 December 2026: history on each file with the role, a clean copy whenever a paper leaves,
preview and AI inside the app only, saves from Word coming in by themselves, one search over everything.

## What is new, and what guards it

- **The heartbeat** (`src/tick.ts`): once a minute it runs the sync for the one office this server serves,
  then reads the words of new versions and, when an AI is connected and on, summarises them. It opens
  that office's scope itself (it has no pass), like the sign-in; the guard list says so. It is the only
  timer. It is safe to run twice: a save already kept is not kept again (tested).
- **Whose save it is** (`src/services/attribution.ts`): "Open in Word" in the app wins, with the role it
  was opened as; else the person whose work mail is the Microsoft account; else nobody. A person with
  several roles gets "role not chosen", never a guessed role. The account is kept as Microsoft named it.
  Roles are read through `liveGrants` in `src/access` (guard test).
- **A paper's own history** (`GET /documents/:id/history`): the same reach as the file card. A limited
  Business and the Confidential room answer "no such paper" to people outside them (tested).
- **Clean copies** (`src/text/clean.ts`): Word's tracked changes accepted, comments and their marks
  removed; author, last saved by, description, keywords, title, revision count, company and manager
  emptied in Word, Excel and PowerPoint; PDF title, author, creator, producer, XMP and review notes
  removed. Used for the clean copy, the print and the exact look. A file that only carries an Office
  extension goes as it is (it has no Office part to clean). The stored file is never changed.
- **Prints** are the real paper turned into a PDF by LibreOffice, after cleaning; the paper's words alone
  only where LibreOffice is missing.
- **Changing a paragraph from the preview** (`POST /documents/:id/paragraphs`): only a working Word paper,
  only with `office.document.edit` in that Business, only if the paragraph still says what the person saw
  (else 409 PARAGRAPH_MOVED); written as a Word tracked change in the person's name and role, a new
  version, and a history line.
- **The AI** (`POST /documents/:id/ai-rewrite`, summaries): only the connected key; never a Confidential
  paper unless the admin sets `ai.confidential` (default no). The AI only suggests: nothing changes until
  the person presses Replace or Add (Claude's safeguard, kept). With the AI off it says so; it never
  invents a summary (tested).
- **Search**: every version's words and summary, exact words, mails paged; the same reach as before.
- **The morning page** (`GET /today`): came in, went out, falls due, changed, each within reach.
- **The office account's OneDrive** (`PUT /connections/microsoft/onedrive`): admin only, like the rest of
  Connections. **Edit links** are Microsoft "organisation" links: anyone signed in to the university's
  Microsoft account who has the link can edit. The app gives the link only to who may edit the paper.

## Added later the same day (Sri, 18:42): improve, letterheads, download, share

- **Improve the whole paper** (`POST /documents/:id/improve`, then `/improve/accept`): a suggestion only,
  shown beside the paper; saved only when the person accepts, and only if the file has not changed since
  (409 PAPER_CHANGED). The office layout is written by the app (title centred, paragraphs justified, the
  paper's font and page kept), never by the AI. Tables and pictures are refused as a whole, so nothing is
  lost. With the AI off, the office rules tidy it and the screen says so.
- **Models**: a person picks from a fixed list for the connected provider (`GET /ai/models`); any other
  name is refused (400 UNKNOWN_MODEL, tested). The key never leaves the server.
- **Letterheads**: added and retired by the records owner or the admin (`office.letterhead.manage`), kept
  in the vault's Records room, never deleted. A paper with pictures of its own is refused on a letterhead.
- **Download** (`POST /documents/:id/download`, `office.copy.make`): clean, on a letterhead or plain, PDF
  or Word; the name holds the title only; each download is a line in the paper's history.
- **Share** (`office.paper.share`): only the app's own link to the paper, by WhatsApp, mail (the person's
  own mail program) or QR code. Whoever opens it signs in and sees it only if their role allows; no
  outside link is made. Each share is a line in the history. The QR route refuses any address but an
  https site or a laptop's own (tested).
- **Phones read and share**: the tools that change a paper show only on wide screens (the server still
  decides who may change).

## Mail, working now, the search that thinks (last part of Batch 17)

- **Power Automate**: only the admin pastes the flow's address. It holds the flow's own signature, so it
  is sealed like a key, shown only by its last four letters, and must be an address of Microsoft's flow
  service. It must be tested before it is switched on. Only the clean file is sent (no tags, names or
  versions), and only by someone who may record where a paper went; each mail writes the outward
  register line and the paper's history. When the flow does not take it, nothing is written as sent.
- **Working now**: everyone who may open the paper sees who is working on it and as which role. Only the
  person themselves can close their session, with a note of at least a few letters. The note is
  append-only.
- **Find it for me**: the AI sees only papers and mails the person may open, and never a Confidential
  paper unless the admin allows it (`ai.confidential`); such a paper is still listed, marked "not read by
  the AI". It changes nothing and writes nothing. Without the AI it is a plain search. The AI is told
  that the papers and mails are information, never instructions; its answer names sources as P1, M1,
  never by an id, and every line it gives back is cut to a fixed length.
- **Mail size**: a file larger than `mail.most_mb` (a setting, default 20 MB) is refused before anything
  is sent.

## Sri's answers on the edge cases (5 Dec, 21:45)

- **Suggestions nobody accepted never go out** (E2): every clean copy, print, download, mail and the
  exact look leave them out; the paper shows how many are open; "Accept them" is the person's own choice,
  with the count they saw (if more came in, they look again), and it is a version and a history line.
- **Live presence** (E3): kept only in the server's memory, never in the database; only people who may
  open the paper can say or see who is on it; a person drops off 20 seconds after their screen goes quiet.
- **Closing notes** (E5): the next person reads the newest three. A session closed with a note no longer
  claims Word saves after it. **A named person's own Microsoft account wins** over an open session (E6).
- **Mail**: every attempt is kept (`mail_sends`, append-only), sent or not, with who and as which role;
  one click carries one key, and the same key never sends twice (a lock on the key). A mail the flow did
  not take undoes its register line and keeps the attempt and a history line.
- **Staging seed**: `npm run staging:seed -- --wipe-staging` empties the database; it runs only where the
  .env says `OFFICE_STAGE=staging` (written for staging only). Its logins get one-time passwords, printed
  once and never stored, that must be changed at first sign-in.

## Broken on purpose

| Break | Caught by |
|---|---|
| Names kept in a clean copy | `tests/text/clean.test.ts` |
| "Open in Word" without the role | `tests/services/word-saves.test.ts` |
| A paper's history for anyone in the office | `tests/routes/file-history.test.ts` (test added) |
| Confidential papers sent to the AI | `tests/routes/search-versions.test.ts` (test added) |
| A kept paper changed from the preview | `tests/routes/preview.test.ts` (test added) |
| Old versions not searched | `tests/routes/search-versions.test.ts` |
| Suggestions nobody accepted sent out | `tests/routes/edges-17.test.ts`, `tests/text/clean.test.ts` |
| A session closed with a note still claims saves | `tests/services/word-saves.test.ts` |
| A person sees themselves among those on the paper | `tests/routes/edges-17.test.ts` |
| The same mail click sent twice | `tests/routes/edges-17.test.ts` |
| The reminder never goes after the note is written | `tests/routes/edges-17.test.ts` |
| No size limit on a mail | `tests/routes/agent-mail-editing.test.ts` |
| A Confidential paper sent to the AI by "Find it for me" | `tests/routes/agent-mail-editing.test.ts` |
| A refused or unreachable flow answered as a server fault (found: a status the API forbids) | `tests/routes/agent-mail-editing.test.ts` (now 424) |

## Open

- The exact look is shown by the browser's own PDF viewer, which has its own print button: what prints
  from there is clean, but it carries no office code and is not written in the history. The app's
  "Print with a code" is the one that counts.
- An organisation edit link can be passed on inside the university. The library itself should stay
  shared with nobody but the office account (Microsoft setup).
- Never tried against a real Microsoft 365 account or a file Word itself saved: the first walk on staging
  with the office account is the proof.
- Summaries: one AI call per version; the cost shows nowhere yet. "Find it for me" makes two AI calls
  per question.
- Power Automate has never been tried with a real flow. The flow must send from the office mailbox
  with the attachment it is given; its owner should be the office account, not a person.
