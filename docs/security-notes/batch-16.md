# Batch 16 — set up and connect from the app: security note

Sri's ruling, 5 December 2026: "No server login, always UI only". Keys work like the Claude console.

## What changed in the safeguards (Claude's, with Sri's yes)

Before: "Keys and secrets stay on the server. They are never typed into a page." Now: keys are pasted
**only** into Admin → Connections, by an admin (`office.connection.manage`), and then:

- sealed at once with AES-256-GCM under `SETTINGS_KEY` (32 random bytes made at install, only on the
  machine, never in Git or in the database);
- write-only: no route returns a key; the screen shows its last four letters and when it was pasted;
- never in the history (the history says "pasted, ends SECX" or "kept"), a log, an error, or an AI call;
- a key sealed under another `SETTINGS_KEY` reads as "cannot be opened, paste it again", never a crash.

## Tried

- Staff, the Chairman and a person of another organisation: 403 on every Connections route.
- The secret is not in any reply, any history row, or the plain columns of the table (tests).
- A sealed text changed by one bit, or opened with another key: refused (tests).
- The setup link: a wrong token and a server with none are refused (403); a second setup, even with the
  right token, is refused (409) and writes nothing; a weak password is refused and writes nothing.
- `office.instance` is the one table outside row-level security: it holds ids, the office's name and a
  moment; the API login may only read it and insert its one row (tested: update and delete refused).
- A connection cannot be switched on until a test passes; any change switches it off until tested again.

## Open

- The setup token is printed by the install script, once; it is useless after the office is set up.
- Rotating `SETTINGS_KEY` means pasting the keys again (no re-sealing tool yet).
- Microsoft's site picker asks for the site's address (works with Sites.Selected); no search of sites.
