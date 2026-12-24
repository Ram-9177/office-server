# Changelog

## 1.5.0 — 23 December 2026

- The editor with two sides (Batch 35): One page, Writing and output, or Two papers. Beside the
  writing: the page as it will print, on a letterhead you pick; the trace (what is changed and not
  saved, and who wrote each paragraph); the history trail, version by version. Two papers: open a
  second Word paper beside the first and write in both, each with its own save. On a phone one side
  shows at a time. The layout chosen is remembered for the visit only, never in the browser.
- A fuller Word in the app (Batch 36): the ribbon (Home, Insert, Layout, View), fonts and sizes,
  colours and highlighter, find and replace (Ctrl+F, Ctrl+H), the headings pane, words and zoom in the
  status bar, full screen, spell check in Indian English. Pasted text is made to fit.
- Auto-save, the people here now, and unsaved work coming back all work in every layout, the second
  paper of Two papers included. The earlier "Beside it" view is replaced by Writing and output.
- Friendlier screens: a pastel theme (green, pink and blue, the top bar too), plain words, a quiet ✓
  when something is done, and a calm "This page is not part of your role" instead of an error.
- Search shows each paper's Business, subfolder, tags and Working or Final as badges, in plain and AI
  results alike.
- History: each label bold, its value plain, in words a person reads.
- Staging uses the office's own names: Sriram (admin), KVK Rao (chairman), Vinay, John and Terry.
- OneDrive at 500 GB: a big folder is read page by page, and when Microsoft asks the app to slow
  down, it waits and tries again.

Database: no new migrations. The update script is enough.

## 1.4.1 — 16 December 2026

- Auto-save in the editor: two seconds after typing stops, the paper is kept as the writer's own
  draft on the server. A closed tab, a lost signal or the sign-out loses nothing; reopening brings the
  work back. A draft is not a version and is seen only by its writer; saving a version clears it.
- The authenticator app is gone from sign-in: a login name and a password, as asked.
- Nothing of the office is kept in the browser: every answer is marked "do not store", the page forgets
  everything at sign-out, and after 15 minutes without use the app signs out by itself.
- The editor's big saves count as costly calls (40 a minute a person, not 600).
- An open paper tells the server "I am here" every 8 seconds instead of 3, and not at all from a
  background tab.
- "Another version of this paper" opens on the last change; a welcome mail that did not go is an amber
  warning; the reading view says where pictures show; Today says "Welcome" at any hour.

Database: two new migrations (the authenticator columns removed, the drafts table added). The update
script runs them; nothing to do by hand.

## Unreleased — 11 December 2026: no authenticator app

Sri's ruling: the office signs in with a login name (or email) and a password only.
- Gone: the six-digit code at sign-in, "Set up an authenticator" on Your sign-in
  (`POST /me/authenticator`, `/me/authenticator/confirm`), the admin's "reset the authenticator too",
  the `signin.admin_needs_authenticator` setting and the production gate behind it.
- Migration `20261211120000_no_authenticator` drops the stored keys (`totp_secret`, `totp_pending`,
  `totp_last_step`). Past sign-in records are kept as they were.
- An older page that still sends `code` at sign-in or `authenticator` on a reset is answered as before;
  the value is not read.
- Still in place: five wrong tries and a 15-minute rest, a first password that must be changed and runs
  out, "Forgot your password?" by mail, sign-out ending every pass.

## 1.4.0 — 11 December 2026

The office's own editor: papers are written and changed in the app, with no Word needed. Every save
is a real Word file and a new version, so compare, Mark Final, the clean copy, print and search work as
before.
- Text and tables: headings, bold, italic, underline, font sizes, alignment, lists, a line across;
  tables with rows and columns added or removed, cells merged and split. "Write a new paper" in the
  Inbox; "Write in the app" on a working Word paper. Old Word papers open in the editor.
- The page: A4 or Letter, upright or sideways, margins, a line at the top and the bottom of every page,
  page numbers ("Page 1 of 3"), and a new page anywhere.
- Pictures and signatures: a PNG or JPEG picture, sized, placed and described; a signature drawn on a
  pad with a finger, a pen or the mouse.
- Side by side while writing: the pages as they print, or the changes from the version opened.
- A save over a newer version is refused, never overwritten.
- Chairman-level polish of the look at every size.

Security: every save is checked on the server against a strict list of parts; pictures are checked by
their bytes (only real PNG and JPEG, 5 MB each, 20 a paper); Word files are read by our own reader that
refuses DOCTYPE and entities; only the editor's saves take a request over 100 KB (up to 30 MB).
New libraries: docx 9.16.2 (server), Tiptap 3.35.2 (web app), both MIT.
No database change. nginx already allows the editor's 30 MB saves (client_max_body_size 100m).

## 1.3.1 — 10 December 2026

- An authenticator app for admin logins is now the office's choice, off by default (Sri, 10 Dec).
  The admin can switch it on in Settings: "Must a login that gives logins, people or roles use an
  authenticator app".

## 1.3.0 — 10 December 2026

Security:
- On live and staging, a login that can give logins, people or roles must set up an authenticator
  app before anything else works; the app takes the admin to Your sign-in.
- A first password (given or mailed) runs out after 7 days (setting `signin.first_password_days`).
- Well-known passwords such as `password123` are refused.
- nginx (by hand on the server): no version shown; hidden files answer 404.

Fixed in the walk of every person:
- Adding a person with an email and a role, with no login name, works: the email is the login name.
- The admin is no longer offered a way into Businesses whose papers she may not open.
- Someone working in the wrong role for a limited Business they belong to is told to switch role.
- Someone who works in one Business only is no longer shown the office-wide Word-save buttons.
- The send-out panel says a reason and a short note are needed before its buttons work.

## 1.2.0 — 9 December 2026

- The admin adds a person with a name, an email and a mobile. The email becomes the login name, and the
  login name and first password go to that email. People sign in with their email and password.
- "Forgot your password?" sends a link by email, good for 30 minutes and used once.
- A mobile number is kept on each person (10 to 15 digits).
- Emailed links use the office's own address (`OFFICE_URL`). Mail needs the Power Automate flow to send
  notices with no attachment.

## 1.1.0 — 6 December 2026

- Everyone except the admin has the same features (Sri's ruling). The Confidential room, the Chairman's
  mailbox and limited Businesses stay given by name; only the admin limits a Business or opens it.
- Mark Final is refused while a paper holds suggestions nobody accepted; marks inside the office start at
  the current Final; a paper's history shows each act at once.
- The look of the whole app (ClearTax-like, light only), the AI in the top bar, the paper on its canvas,
  Today's real totals; the Chairman greeted by his title; 44 px links; one main on every screen.
- Staging fills itself with a working fortnight as every role (staging only, never live).
- npm audit at 0.

## 1.0.0 — 6 December 2026

The first release of the Chairman's Office app (office-server and office-ui carry the same number).

- Batches 0 to 14: the office's papers, Businesses and Matters, versions and Final stamps, the inward and
  outward registers, search, sign-in, print with a code, mail, Microsoft 365 (OneDrive) and the AI door.
- Batches 15 to 18: people in the app, setup and connections from the app, live and staging, Word saves
  every minute, each paper's history, the ledger preview, mail from Microsoft and more accounts.
- Batch 19: a reason for every download, print and share; changes since you last looked; side by side;
  letterhead printing fitted by the AI; voice notes (off with Claude).
- Batch 20: AI picked by level (Low, Medium, Top, Topmost) with its cost.
- Batch 21: signing out ends every sign-in; limits on sign-in, calls and costly work; daily and monthly AI
  caps; security headers; CloudFront in front.

Before this release reaches live behind CloudFront, live's `.env` must hold `OFFICE_PROXIES=2`.
