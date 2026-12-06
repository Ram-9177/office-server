# Batch 18 — mail under one Microsoft umbrella, and the AI beside a paper: security note

Sri's asks, 5 and 6 December 2026: one Microsoft account for the whole office, a Business's own
Microsoft 365 added under it, personal Gmail only by forwarding; and an AI inside the paper that reads
the paper, looks where the person says (this paper, the office, the web, deep research), with the model
the person picks, and works with any of the three AI companies.

## What is new, and what guards it

- **Mail is really read now** (`src/mail/sync.ts`). Until this batch no mailbox was ever read from
  Microsoft. Now the heartbeat reads Inbox and Sent Items only, page by page, through Microsoft's own
  "what changed" list, with its place kept per folder. Each mailbox runs in its own savepoint: one that
  fails is marked with a plain sentence (`last_error`) and the others go on (tested).
- **More Microsoft accounts** (`office.mail_accounts`, `/mail-accounts`): admin only. The key is sealed,
  sent once, shown again only as its last four letters (tested). The office's own account cannot be added
  twice (`IS_THE_PRIMARY`), the same tenant cannot be added twice (`ALREADY_ADDED`). An account is
  switched on only after a test that Microsoft accepts (`NOT_TESTED`, tested).
- **Choosing an account** (`GET /mail-accounts/choices`, `office.mail.connect`): names and ids only of
  accounts that are switched on; never a tenant, a client id or a key (tested, and a break of the "on"
  filter was caught).
- **Whose mail it is.** A mailbox may name a Business only if the person works in it (`NO_SUCH_BUSINESS`).
  Mail of a Business is shown only to people who reach that Business, the mailbox's owner and the
  Chairman; one shared rule (`visibleMail`) serves the mail list, the file card, search, the office
  search agent and the AI, so none of them can show more than another (tested).
- **Gmail** is refused with the forwarding steps (`FORWARD_GMAIL`). No Gmail library, no Gmail keys.
- **The AI beside a paper** (`POST /documents/:id/ask`): the same reach as the paper. Confidential papers
  are refused unless the admin set `ai.confidential`. The paper's words go to the AI company only when
  the admin's setting allows it; the answer says when they did not (`sentPaper`). Web and deep research
  only with a model that can search (`MODEL_CANNOT_SEARCH`) and within the admin's limits
  (`ai.web_searches`, `ai.deep_searches`). The office search uses the person's own reach. Sources are
  listed; the AI never stamps, edits, moves, deletes or sends.
- **Any model of the three companies.** When the admin tests the AI key, the live model list is read and
  kept; a model not on it is refused (`UNKNOWN_MODEL`). The key stays sealed.
- **Change the whole paper as asked** (`improve` with `ask`): the same rules as improve, plus the AI must
  be on and the paper not Confidential. The result is shown beside the paper; nothing is saved until the
  person chooses "Use this".

## Tried against it

- Kiran, who works only in Family Holdings, connects a Family Holdings mailbox and sees only his own
  mailboxes; Babu cannot name Family Holdings.
- An untested account cannot be switched on, and is not offered to anyone.
- The choices list carries no tenant, client id or key.
- Web research with a model that cannot search is refused before any call goes out.

## Open

- The real Microsoft and AI companies have not been called from these tests (pretend servers only).
- Search under 100 calls at once fills the ten database connections (found in the load test; two
  rewrites were slower and were taken back). For the pilot's size this is acceptable; to look at again.
- Node 20 is not in this cloud session: the checks ran on Node 22.
