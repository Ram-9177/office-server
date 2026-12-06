# The build plan on one page

What to build is in `../Plan_Chairmans_Office_Document_System.md`. This page gives the order, and the
decisions every step shares. Each batch gets its own file here when it is built.

## 1. The shape

- Two repositories, in the Kitchen pattern: `office-server` (this API) and `office-ui` (the web app).
- One PostgreSQL schema, `office`. Two logins. Row-level security on every table.
- **The office** is the `campus` of the pass. **A Business** is the unit a role can be scoped to
  (`business_id`, where Kitchen has `kitchen_id`). **A Matter** is one file of work inside a Business.
- **Files live in the vault**: the one shared Microsoft 365 account's SharePoint site, in six rooms
  (Inbox, Working, Records, Library, Legacy, Confidential). All file calls go through `src/vault/`.
  Until Sri finishes the Microsoft setup, a stand-in vault keeps files in a local folder. Switching to
  Microsoft is a change of settings, not of code.
- **Mail is many mailboxes.** Each person's mail may live somewhere else, so each mailbox is connected by
  its own owner, once: Microsoft 365 or Outlook, Gmail, or any other mail by IMAP. The app reads them all
  through one interface (`src/mail/`), and each mailbox has its own rule for who may search it.
- **AI tools** reach the app through one API (search, fetch, see, manage). It calls the same routes as the
  screens, as the signed-in person.

## 2. The batches

| Batch | What | State |
|---|---|---|
| 0 | Foundation: repos, database, passes, row-level security, permissions, history, settings, bench | built |
| 1 | Businesses and Matters; who is named for a limited Business | built |
| 2 | The vault and its stand-in; the Inbox; fingerprints; filing into a room and a Matter | built |
| 3 | Working drafts and versions; Mark Final; revisions; withdraw; the file card | built |
| 4 | Registers (inward, outward) and where each final went | built |
| 5 | Search: text from Word, Excel and text files; one prompt over papers and registers | built |
| 6 | The office's own sign-in: logins, passwords, sessions; people and roles screens | built |
| 7 | Paper: print any version with a code, scan back onto that version | built (`build-plan/B07_Paper.md`) |
| 8 | Who changed what: sessions, paragraph-level changes, compare two versions | built (`build-plan/B08_Changes.md`) |
| 9 | Mail: many mailboxes, each connected by its owner; hide a mail; search with papers | next |
| 10 | The Microsoft vault: Graph calls, the sync every few minutes, the tick | needs the handover sheet |
| 11 | The one API for AI tools (MCP) with sign-in for each person | |
| 12 | AI inside the app: suggested tags, change notes, answers with sources | needs an AI key |
| 13 | Scans read by OCR; old files in three passes; twins | built |
| 14 | The full test, the load measure, and going live | built; going live is Sri's (deploy/GO_LIVE.md) |

The "State" column is kept true in `../WHERE_WE_ARE.md`.

## 3. The catalogue of permissions

Roles: `staff` (S), `records_owner` (R), `admin` (A), `chairman` (C). Two trusts given by name:
`confidential_reader`, `chairman_mail_reader`. A permission enters the code in the batch that first needs it.

| Permission | What it allows | Who | Batch |
|---|---|---|---|
| `office.me.view` | Enter the app, see your own name and roles | all | 0 |
| `office.business.view` | See the Businesses open to you | S R A C | 1 |
| `office.business.manage` | Create, rename, limit or close a Business | R A | 1 |
| `office.matter.view` | See the Matters of a Business | S R C | 1 |
| `office.matter.create` | Create a Matter | S R | 1 |
| `office.matter.manage` | Rename, close, reopen or merge a Matter | R | 1 |
| `office.role.view` | See who holds which role | R A | 1 |
| `office.role.give` | Give a role, or end one | A | 1 |
| `office.history.view` | Read the record of every act | R A | 1 |
| `office.inbox.view` | See what is waiting in the Inbox | S R | 2 |
| `office.inbox.add` | Drop a file into the Inbox | S R | 2 |
| `office.inbox.file` | File a paper from the Inbox, or refuse it | S R | 2 |
| `office.document.view` | See and open papers in the Businesses open to you | S R C | 2 |
| `office.document.refile` | Move a paper to another Matter or room | R | 2 |
| `office.confidential.open` | Open the Confidential room | C, by name | 2 |
| `office.document.edit` | Create a draft, save a new version, change its tags | S R | 3 |
| `office.document.stamp` | Mark Final: a new revision or a small correction | S R | 3 |
| `office.draft.delete` | Delete your own draft | S R | 3 |
| `office.draft.deleteany` | Delete anybody's draft | R | 3 |
| `office.revision.withdraw` | Withdraw your own stamped copy before it goes out | S R | 3 |
| `office.revision.withdrawany` | Withdraw any stamped copy | R | 3 |
| `office.copy.make` | Make a clean stamped copy for outside | S R | 3 |
| `office.register.view` | See the inward and outward registers | S R C | 4 |
| `office.register.add` | Write a line in a register; strike a line you wrote yourself | S R | 4 |
| `office.register.strike` | Strike any line of a register | R | 4 |
| `office.submission.record` | Record where a final went | S R | 4 |
| `office.search.use` | Search the papers and the registers open to you | S R C | 5 |
| `office.login.manage` | Give a login, reset it, unlock it or switch it off | A | 6 |
| `office.person.manage` | Add a person, change their details, or mark them as left (until the office joins UOS) | A | 15 |
| `office.print.make` | Print a stamped copy with a code for signature | S R | 7 |
| `office.scan.attach` | Attach a signed or received scan onto the stamped copy it belongs to | S R | 7 |
| `office.setting.view` / `.change` | See and change the office's settings | A (R sees) | with the first setting |

Still to come with their batches: changes, research checks, mail, mailboxes,
connections for AI tools, people and logins.

## 4. Decisions every step shares

1. **A place** is the office and one Business, or the office as a whole. A limited Business says so in its
   place, and only a role that names it reaches it.
2. **The admin runs the system and does not read the papers.** No document permission is in the admin's role.
3. **The stand-in vault is real code**, with the same refusals as Microsoft's (a move between rooms is
   refused; a copy carries the history). It is refused when `NODE_ENV` is `production`.
4. **A fingerprint (SHA-256) is taken of every file** the moment it arrives. The same bytes are never filed twice.
5. **Stamped file names** follow the plan: `CODE_Title-with-dashes_Rev02_2026-12-02.ext` inside Records.
   A clean copy for outside has no revision in its name: `Title-with-dashes.ext`.
6. **Register numbers** run per financial year (April to March), `IN/2026-27/0001`, and are never reused.
7. **No new package** without a yes. PDF text, OCR, QR and PDF stamping wait for that yes; until then a
   paper whose words cannot be read says "words waiting", never "no words".
