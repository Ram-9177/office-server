# Security note — batch 4, the registers

3 December 2026. Cloud session, Node 22, the machine's own PostgreSQL 16.

## What could go wrong, and what stops it

| Risk | What stops it | Proved by |
|---|---|---|
| Someone reads a line of a Business they are not named for | The list is cut to the person's reach; changing or striking such a line answers "no such line" | `register.test.ts`, "a line of a limited Business…" |
| A line gives away a paper of the Confidential room (its subject, its receiver) | A line about such a paper is marked confidential by the server, and shows only where that room opens for the person | "a line about a paper of the Confidential room…" |
| A paper the person may not see is named on a line | The paper is looked up as that person first: "no such paper" | same test |
| Two lines get one number, or a number is used again | The counter's row is held inside the act; the database also refuses a second line with the same number | "two people entering at the same moment…" |
| A line is rewritten or removed to hide where a paper went | The API's login may insert, and update only: their number, proof, due day, kept at, and the strike. Never delete | "the database itself keeps a line…" |
| A final is taken back after it left | A stamped copy with a line that says it went cannot be withdrawn | "a copy that has gone out cannot be withdrawn" |
| The revision number leaks outside | It is shown on screens inside the office only. Nothing in this batch prints or sends | by reading; printing is batch 7 |
| Another office or organisation reads the register | Row-level security, as on every table | "a pass from another office…" |

## Checked

- 21 tests of the routes; `npm run check` green: 631 tests, 9 migrations on an empty database.
- 16 deliberate breaks in the server and 12 in the web app, one at a time: all caught.
- Walked in a real browser as Babu, the Chairman and the admin, at 1440 and 390 wide. One fault found
  and mended: the file card said "written by someone" under a final (the name was not read).
- Load, 1,000 made-up people, 3,000 calls, 100 at a time, **on an almost empty register**:
  `GET /register?direction=outward` median 322 ms, 95th percentile 515 ms; `GET /register?q=bank`
  304 / 425 ms; 0 failed. It must be measured again with a year of lines (batch 14).

## Open

- Looking for words uses `ILIKE` with no index: fine for thousands of lines, to be replaced by the
  search of batch 5.
- A receiver typed two ways ("SBI" and "State Bank") counts as two holders. Only capitals and spaces are
  forgiven. A list of known parties would mend it; not built.
- The day a line is about can be any past day. Nothing stops a line dated years back.
