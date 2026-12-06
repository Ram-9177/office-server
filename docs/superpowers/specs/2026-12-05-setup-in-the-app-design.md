# Set up and connect from the app, never the server (Batch 16) — design

Agreed with Sri, 5 December 2026: "No server login, always UI only." Keys work like the Claude API
console: paste, switch on or off, test.

## Intent

Once the machine is running, nobody logs into it. The office is set up, and Microsoft 365 and AI are
connected, from the browser by an admin. The server's own file keeps only what the machine needs to
start: the database, its own keys, and two values made at install (`SETTINGS_KEY`, `SETUP_TOKEN`).

## Goals (this batch)

1. **First visit:** while the office is not set up, the app shows a setup page. With the setup link
   (it carries `SETUP_TOKEN`) an admin names the organisation and the office and makes the first admin,
   choosing the password there. Then the page is gone for good. No password is printed anywhere.
2. **Admin → Connections, Microsoft 365:** paste the tenant id, the client id and the client secret
   (with its expiry date), paste the SharePoint site's address, pick its library from a list, test,
   switch on. Files go to that library.
3. **Admin → Connections, AI inside the app:** provider (Claude, OpenAI, Gemini), model, paste the key,
   test, switch on. Off means the offline helper, as today.
4. **The server starts with none of these set.** A part not connected answers "not connected yet" in
   words a person understands, never a crash.

## Non-goals (listed as gaps, later batches)

Settings screen with the office's limits (law 10); status page; backups in the app; staging band;
error mail; updates from the app; off-site backup copy.

## Anti-goals

- A key is ever shown again, logged, exported, put in history, sent to an AI or to the browser.
- Anyone but an admin sees or changes a connection.
- The setup page can be used after the office is set up, or without the setup link.

## Decisions

- **Keys (changes Claude's safeguard, with Sri's yes):** pasted only into Admin → Connections;
  write-only (the screen shows `••••` and the last four letters, and when it was set); sealed with
  AES-256-GCM under `SETTINGS_KEY`, which never leaves the server; every paste, change, test and switch
  is in the history without the key.
- **Where:** `office.connections`, one row per office and kind (`microsoft`, `ai`), protected by
  row-level security like every business table. The vault reads its office's row with the site's own
  scope, and keeps it for a minute (cleared at once on a change on this server).
- **The office's ids** live in `office.instance`, one row, no personal data. It is the one table outside
  row-level security: sign-in must know the office before anyone has a pass (as Kitchen's question 21).
  The app login may read it and insert its one row; nobody may change or delete it.
- **The server's file still wins** when it names a value (`MS_*`, `AI_*`, `OFFICE_*`): laptops and the
  tests keep working as today.
- **Microsoft secret, not certificate:** Sri chose paste. The card warns 30 days before the secret's
  expiry date.
- Permission `office.connection.manage`, in the admin's bundle only.

## Approaches considered

A. Settings in the app with a Microsoft certificate (nothing secret typed). B. Settings in the app with
keys pasted, write-only and sealed (chosen: Sri wants the Claude-console way). C. A screen that edits the
server's file and restarts it (rejected: the web app could rewrite its own server).

## Left to the builder

Names of routes and files; the exact sentences; the look follows the ONE Desk style of the app.
