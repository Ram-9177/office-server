# Security note — batch 11, one door for AI tools (MCP)

4 December 2026. MacBook (macOS), Node v20.20.2, Homebrew PostgreSQL 16.10.

## What could go wrong, and what stops it

| Risk | What stops it | Proved by |
|---|---|---|
| An AI client accesses the Confidential room | `search`, `fetch`, `see`, `file_item`, `tag`, and `record_submission` inside `src/mcp/index.ts` explicitly exclude `room = 'confidential'` and answer `404 NOT_FOUND` | `mcp.test.ts` |
| An AI tool calls destructive actions (`stamp`, `delete`, `withdraw`, `role` changes) | `ALLOWED_MCP_TOOL_NAMES` limits `tools/list` and `tools/call` strictly to the 7 permitted tools; blocked calls return `-32601` and log `allowed = false` in `office.ai_calls` | `mcp.test.ts` |
| AI-written research notes look like human-verified records | `save_note` writes only to `room = 'library'` with `origin = 'ai'` and `checked = false`; `fetch` prefixes `[... · Unchecked AI research]`; only a person holding `office.research.check` can call `POST /documents/:id/check` | `mcp.test.ts`, `Mcp.test.tsx` |
| A revoked or disabled AI client keeps working | `POST /mcp` requires an active `office.ai_connections` row backed by an enabled `office.ai_apps` row; Admin switch-off blocks further MCP calls immediately (`403 AI_SWITCHED_OFF`) | `mcp.test.ts`, `Mcp.test.tsx` |
| MCP call history is forged or altered across campuses | `office.ai_calls` is protected by `office.protect_table` and `office.append_only`; all 3 AI tables enforce campus RLS | `row-level-security.test.ts`, `roles-history-settings.test.ts`, `schema.test.ts` |

## Checked

- `office-server`: 61 test files / 719 tests + `check:fresh-db` (15 migrations, 33 tables).
- `office-ui`: 16 test files / 287 tests (`Mcp.test.tsx` at both 390 and 1440px).
- Deliberate breaks: 5 of 5 caught in `office-server`, 3 of 3 caught in `office-ui`.
