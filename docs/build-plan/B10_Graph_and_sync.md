# Batch 10 — Microsoft Graph vault and sync tick

Built on 4 December 2026. What it is for: replacing the local folder stand-in with the real Microsoft 365 SharePoint document library (`VAULT=microsoft`) and exposing full vault sync status and tick endpoints.

## What was built

- **Microsoft Graph Drive vault (`src/vault/graph.ts`):**
  - Implements the full `Vault` contract over Microsoft Graph v1.0 (`put` small & chunked `createUploadSession` uploads, `save`, `read` latest & historical versions, `stat`, case-insensitive `find`, `versions` oldest-first, async `copy` with monitor polling vs frozen copy without history, `rename` with name-collision checks, `remove`, delta `changes` with automatic reset on expired cursor `410`, and SharePoint `editLink` `webUrl`).
  - Partitions each organisation and campus cleanly under `offices/{orgId}/{campusId}/{room}/...`.
  - Isolates OAuth2 `client_credentials` token caching and `Authorization` header generation inside `src/auth/external.ts`.
- **Configuration (`src/config.ts`, `src/index.ts`, `.env.example`):**
  - Reads optional `MS_TENANT_ID`, `MS_CLIENT_ID`, `MS_CLIENT_SECRET`, `MS_SITE_ID`, `MS_DRIVE_ID`, `MS_GRAPH_BASE_URL`, `MS_AUTH_BASE_URL`. `VAULT=microsoft` wires `microsoftGraphVaults` cleanly and refuses startup if Microsoft credentials are missing.
- **Sync service & routes (`src/services/sync.ts`, `src/routes/sync.ts`):**
  - `GET /sync/status` (`office.inbox.view`) reports last sync times and cursors per room from `office.sync_state`.
  - `POST /sync/tick` (`office.inbox.add`) runs `lookInInbox`, `lookInWorking`, and `readStaleTexts` together.
  - Shown on the `Inbox` screen (`Synced: inbox (...) · working (...)` and **Run sync tick**).
