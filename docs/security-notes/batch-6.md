# Security note — batch 6, sign-in

3 December 2026. Cloud session, Node 22, the machine's own PostgreSQL 16.

| Risk | What stops it | Proved by |
|---|---|---|
| A stolen copy of the table gives the passwords | Only a salted scrypt hash is kept (N 32768) | `secrets.test.ts` |
| Guessing a password | Five wrong tries, then a fifteen-minute rest, even with the right one | `signin.test.ts` |
| A stranger learns which names exist | The same answer for every wrong try; the password is hashed even for a name that does not exist, so it takes as long | `signin.test.ts` |
| A stolen password alone signs in | The authenticator's code, for whoever set one up | same |
| A code seen over a shoulder is used again | A code works once | same, and `secrets.test.ts` |
| A password handed over is used for good | It gives no pass; it must be changed in the same step | same |
| The admin takes over their own or another's sign-in quietly | No reset or switch-off of their own login; every reset is in the history (never the password) | same |
| A password or key in the logs or history | Neither is ever written; tests look for them | same |

Checked: `npm run check` green in both repositories. Deliberate breaks: 15 in the server (one caught
only after a new test) and 10 in the web app, all caught. Walked in a real browser: the admin gave Babu
a login, Babu chose his password, set up the authenticator with a code worked out from the key, signed
out, and signed in again with password and code.

Open: the authenticator key is kept in the database as it is (a second key to wrap it would be a
second secret to keep); no limit across many names from one address; a pass cannot be ended early.
