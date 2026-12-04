# Batch 11 — One door for AI tools (MCP) & research checks

Built on 4 December 2026. What it is for: giving external AI tools one controlled door (`POST /mcp`) scoped strictly to the signed-in person's reach, hiding the Confidential room, flagging AI-saved Library notes as Unchecked until reviewed by a person, and giving Admins an instant kill-switch.

## What a person can do

- **Approve and control AI apps (`/ai`, Admin `office.ai.manage`):** Add or disable approved AI apps (`POST /ai/apps`), see all connections (`GET /ai/apps`), inspect the append-only call log (`GET /ai/calls`), and switch off any user's AI connection (`POST /ai/connections/:id/switch`).
- **Connect an AI tool (`POST /ai/connections`, `office.ai.connect`):** Staff and the Chairman can connect or switch off their own allowed AI app.
- **MCP JSON-RPC 2.0 endpoint (`POST /mcp`, `office.ai.connect`):**
  - Requires an active enabled connection (`ai_apps.enabled` and `ai_connections.active`).
  - Exposes only 7 tools: `search`, `fetch` (prefixed with title/room/status/revision/check state, paged `4000`-char chunks), `see`, `save_note` (saves strictly into `library` with `origin: 'ai'`, `checked: false`), `file_item`, `tag`, `record_submission`.
  - Refuses all access to `confidential` room documents (`404`), and blocks dangerous tools (`stamp`, `delete`, `withdraw`, `role` changes) while logging blocked calls in `office.ai_calls`.
- **Mark research checked (`POST /documents/:id/check`, `office.research.check`):** Staff review AI-saved Library notes and mark them Checked; UI shows an **Unchecked AI research** banner on `Document` and badge on `Matter`.

## Tables and permissions

Tables: `office.ai_apps`, `office.ai_connections`, `office.ai_calls` (`20261204110000_mcp`, all protected by `office.protect_table`; `ai_calls` protected by `office.append_only`).
Permissions: `office.ai.view`, `office.ai.connect`, `office.ai.manage`, `office.research.check`.
