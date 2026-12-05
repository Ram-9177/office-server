# Batch 17 — every file's own history, clean copies going out, one search box

Design, 5 December 2026. Asked for by Sri for the Chairman's Office app (office-server + office-ui).

## Why

The office must always know who did what to each paper, and as which role. A copy leaving the campus
must carry none of that. Finding a paper must take one box on any screen.

## What Sri decided

- **History lives on the file.** Each paper's page shows its own history (made, opened, edited, renamed,
  moved, printed, sent, deleted), each with the person, the role used and the time. The full History
  page stays for the people allowed to see it.
- **The app is where everything is done.** Saving, opening, filing, finding, printing and sending all
  happen in the app. Microsoft 365 is used only to edit Word and Excel files and to view PDFs. Every
  kind of file is stored in the Microsoft library.
- **Two ways a file gets edited:**
  1. **Mostly from the app (approach A).** Edit is pressed in the app → the app writes down who and which
     role → the file opens in Word or Excel online. Versions Microsoft saves during that visit are put
     on the file's history under that person and role, one line per visit (not per autosave).
  2. **Sometimes straight in Word or Excel.** The edit is still caught and saved in the app's history.
     The app already notices versions saved straight in the Working room (`lookInWorking`); it now also
     reads who saved them from Microsoft and matches that account to a person. The line says
     "edited straight in Word" and names the role only when the person has just one; otherwise
     "role not chosen". An account no person matches shows as "Not known (account …)" and flags the
     file for the admin.
- **Approaches set aside:** download-edit-upload (slow, two copies drift apart); an editor inside the app
  (cannot keep real Word or Excel layouts).

## Goals

1. A History panel on the Document screen, paged, newest first, from `office.history` for that record.
2. Editing visits build on Batch 8: `POST /documents/:id/open-edit` already writes an
   `office.edit_sessions` row and a history line with the role. Now the sync tick ties each version
   Microsoft saves (picked up by `lookInWorking`) to the open session of the same person within a time
   window, and writes one "edited" history line per session with person and role; a version with no
   session goes to the person behind the Microsoft account (case 2).
3. A person's Microsoft account (their work mail) kept on the person, set by the admin on People.
4. Clean copy out: whenever a file is printed for outside or attached to outgoing mail, the copy sent is
   made fresh: in Word, tracked changes accepted and comments removed; in Word, Excel and PDF, the
   author, last-saved-by, company and similar fields emptied. The stored file is never changed. The
   history records that a clean copy went out, to whom, by whom, as which role.
5. One search box in the top bar of every screen, opening the existing search results; results open the
   file in the app. Search also reads an AI summary made once per file version when the AI connection is
   on (and the typed summary as today). AI off → search still works without it.

## Added by Sri (5 Dec, 16:34)

- **Saves come in by themselves.** Today the sync with Microsoft runs only when `POST /sync/tick` is
  called: nothing calls it on its own. The server now runs it once a minute (one timer, safe to run
  twice, catches up after a stop), so a save in Word shows in the app within about a minute.
- **One store: the office account's OneDrive.** Admin → Connections today asks for a SharePoint site and
  library. It now also takes the office account's work mail and uses that account's OneDrive
  (`/users/{account}/drive`); every file of every kind is kept there and nowhere else.
- **Anyone's Word, our app's record.** A person may edit with any Microsoft account. When they opened the
  file from the app, the history line shows both: the app's person and role, and "saved in Word by
  <Microsoft account name>". After each save the app checks the file arrived whole (size and
  fingerprint of the version it fetched) and says so on the line; a save it could not fetch is shown as
  "save not fetched yet" and tried again on the next minute.
- **The Chairman's search is the end goal.** One search returns, for each paper found: every version
  (not only the newest), each with its own AI summary and the place the words matched; the mails that
  match (search already looks in mail, five at a time: it becomes a full, paged part of the results);
  and **exact match** when the words are put in quotes or "Exact" is ticked (whole phrase, letter for
  letter, in names, words inside files, summaries and mails). Today only one text is kept per paper
  (`document_texts` by document); each version now keeps its own text and summary.

## Added by Sri (5 Dec, 16:41 to 16:52)

- **Editing is Word and Excel, end to end.** No editor of our own for the whole file.
- **Preview in the app only.** Two views of a Word, Excel or PDF file inside the app:
  - **Who added what** (the default for Word): the app draws the file from its own words, and every
    part that was added or changed carries a small tag, *Role · date · time* (and the person's name on
    hover). Deleted words show struck through, tagged the same way. The tags come from Word's tracked
    changes (the app sets the author to the person and role when it opens the file to edit) and, where
    tracking was off, from comparing each version with the one before it (Batch 8's comparison), each
    version belonging to the person, role and time of its save.
  - **Exact look**: Microsoft's own viewer inside the page, read-only, for layout.
  Printing is done only from the app: the print is made from the clean copy (no tags, changes accepted,
  comments and names removed), with the office's code on each page as today. Tags show only inside the
  app. Every copy that leaves (clean copy, print, mail out) has none: changes
  accepted, comments and names removed.
- **Change content from the preview, through the app's API.** In the Who added what view a person may add
  a paragraph, change one or remove one (create, update, delete), by hand or with the AI (select →
  right-click → AI → their prompt → Replace or Add below). Each change is written into the real Word
  file as a tracked change with the person and role, saved as a new version, and tagged like any other.
  The AI is only the connected key and model, never an outside site; nothing changes until the person
  presses Replace, Add or Save. Excel and PDF: preview and tags only; their content is changed in Excel.
- **AI research in the app.** On each file and on search: ask, compare versions, research across files and
  mails, draft. Answers are saved only with the person's yes, as a note in the Library.

## Non-goals

- Per-keystroke history inside Word. Microsoft's own version list stays the detail.
- Editing any other kind of file in the app.
- Changing who may see what: the panel and search follow the same reach and Confidential rules as now.

## Anti-goals

- A clean copy that still holds a name, a comment or a deleted line.
- A history line that can be edited or deleted.
- An AI summary sent to the AI for a Confidential paper unless the admin allows it (off by default).

## Constraints

- Office stack and rules as now: tests first, RLS on new tables, append-only history, no real data,
  nothing pushed to `main` or `development`.
- New libraries need a yes. Cleaning Word and Excel uses Node's own `zlib` with the zip reader already
  in `src/text/`, plus a small zip writer of our own; PDF uses pdf-lib, already used. No new package.
  (WHERE_WE_ARE said this "needs a document tool": this design does it without one.) Every clean copy is
  checked by a test that opens it and finds no author, comment or deleted line.

## Left to the builder

The time window for matching a version to a visit (proposed 10 minutes after last seen), the panel's
look within the existing screens, the summary's length, and the names of codes and routes.

## From the end-to-end review (5 Dec, 17:00)

The review (Sri's doc "Chairman's Office app — end-to-end review") ran the app with made-up data as staff,
records owner, Chairman and admin, at desktop and phone sizes. What it adds to this batch:

- **Real prints.** Today's print is the letter's words retyped as plain text. A print is made from the real
  file turned into PDF (Microsoft's own conversion, `/content?format=pdf`; LibreOffice on the laptop), then
  cleaned, then given the office code on each page.
- **The clean copy test:** today's clean Word copy still holds `dc:creator`, `dc:description` (a comment) and
  `cp:revision`. The test opens every outgoing copy and fails on any of them.
- **Edit access through the app:** `editLink` returns the file's web address, which only works for someone
  the library is already shared with. The app gives each person an edit link made for them.
- **Screens by person:** a home for each person (the Chairman's "new and changed for you"); the search box in
  the top bar for every role, the Admin included; plain words (no "AI doors", "POST /mcp", "sync tick" for
  staff or the Chairman; AI doors in the Admin's menu only); the file card opens on preview and history, Mark
  Final behind a button, one "Send out" (clean copy, print, where it went) near the top; role on every
  version line, "Download v1" not "Save v1"; preview beside the Inbox's filing form; Mail list first; one
  person page (details, work mail, login, roles).
- **Heavy work off the request:** OCR, PDF making and AI summaries run in the heartbeat, one at a time.
- **The manual** says staff cannot Mark Final; the app lets them (law 5). The manual is corrected.
