# Batch 9 — Mail: many mailboxes, Personal skipped, hide private, outward auto-fill

Built on 4 December 2026. What it is for: the plan, "Mail integration" (with Sri's multi-mailbox design).

## What a person can do

- **Connect your own mailbox (`POST /mailboxes`, `POST /mailboxes/:id/disconnect`):** Staff connect Microsoft 365, Google Workspace, IMAP, or stand-in mailboxes with a start date and visibility (`office`, `owner`, or `chairman` only if holding `office.mail.chairman`).
- **Sync and clean intake (`POST /mailboxes/:id/sync`):**
  - **Personal folder skipped:** messages in `Personal` are never imported.
  - **Start date & noise filtered:** messages before `start_date` and newsletters (`unsubscribe`) are ignored.
  - **Deduplicated:** messages sharing an `internet_message_id` across mailboxes merge into one record with `mailboxCount`.
  - **Outward auto-fill & draft notice:** attachments in Sent folders whose fingerprint matches an outward clean copy or stamped revision auto-fill the Outward register (`outwardAdded`); unstamped working papers sent out raise a `draft_sent_outside` notice for the Records owner (`GET /mail/notices`).
- **Owner privacy & filing (`POST /mail/:id/hide`, `POST /mail/:id/file`):** Any mailbox owner can hide a private mail (`office.mail.hide`). Staff can file any visible email into a Business/Matter (`office.inbox.file`), and `GET /search` searches emails alongside papers and registers.

## Records and routes

Tables: `office.mailboxes`, `office.mail_messages`, `office.mail_notices` (migration `20261204100000_mail`, all protected by `office.protect_table` and campus/org RLS).

| Route | Permission |
|---|---|
| `GET /mailboxes`, `GET /mail` | `office.mail.view` |
| `POST /mailboxes`, `POST /mailboxes/:id/disconnect`, `POST /mailboxes/:id/sync` | `office.mail.connect` (plus `office.mail.chairman` for Chairman visibility) |
| `GET /mail/notices` | `office.register.view` |
| `POST /mail/:id/hide` | `office.mail.hide` (owner only) |
| `POST /mail/:id/file` | `office.inbox.file` |
