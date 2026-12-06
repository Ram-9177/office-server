# Batch 17 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every paper carries its own history with roles, reads inside the app with tags, leaves the office clean, and is found by one box — built around the Chairman.

**Architecture:** A heartbeat in the server pulls Word saves and ties them to the person and role; a preview service draws a paper from its versions with tags; a cleaner rewrites Word, Excel and PDF files with Node's own zlib; prints are the real file turned into PDF by LibreOffice; search keeps a text and summary per version. The web app gains a reading screen in the ledger look, a search box on every screen and a morning page.

**Tech Stack:** as `CLAUDE.md` (no new package): Express, Knex, zod, pdf-lib, Node zlib; React 19, TanStack Query, Tailwind 4.

**Spec:** `docs/superpowers/specs/2026-12-05-file-history-clean-copies-search-design.md`

## Global Constraints

- Branch `feat/batch-17-file-history` in both repos, from `feat/batch-16-setup-in-app`. Never commit to `main` or `development`; never `--no-verify`.
- No new package (spec, Constraints). Every new table: `protect_table`, RLS forced.
- History only through `writeHistory`; append-only.
- Nothing that leaves the office shows a revision number, a tag, a name saved inside the file or a comment (law 7).
- Made-up data only. Plain words on screen: no "MCP", "sync tick", "POST".
- The AI is only the connected key; Confidential never goes to it unless the admin allows (setting `ai.confidential`, default off).

## Review Focus

1. A Word save whose Microsoft account matches nobody → history line "Not known (account …)", never a crash or a wrong person.
2. A clean copy of a file with tracked changes, comments and a custom author → none of them inside, and it still opens (valid zip, valid XML).
3. A heartbeat that runs twice at once or after a long stop → one version per save, no duplicate history lines.
4. A paper in a limited Business or the Confidential room → its preview, history, versions and summary are refused to people outside it, and never sent to the AI by default.
5. A PDF or Excel paper in the preview → shown (exact view), with tags only where the app can tell; never a broken screen.

## Tasks

### Task 1: The heartbeat and Word saves with person and role
**Files:** Create `src/tick.ts`, migration `20261205140000_batch_17.ts` (edit_sessions + assignment_id, versions + saved_in_word_by, people's `microsoft_account`), modify `src/services/revisions.ts` (`lookInWorking` attributes), `src/vault/{index,graph,standin}.ts` (`VaultVersion.savedBy?: {name,email}`), `src/index.ts`.
**Interfaces:** `startTick(deps): { stop(): void }`; `attributeSave(tx, paper, file, at) → { userId|null, assignmentId|null, role|null, account|null }`.
- [ ] Tests: save inside an open session → history `edited` with session's person and role; save with matching account, one role → that role; several roles → role null ("role not chosen"); unknown account → actor null with account; tick twice → one version.
- [ ] Implement, run, commit.

### Task 2: History on each file
**Files:** `src/routes/documents.ts` (`GET /documents/:id/history`), tests.
- [ ] Tests: staff who can open the paper see its lines with role labels; someone outside the limited Business gets 404; paged.
- [ ] Implement, commit.

### Task 3: Clean copies and real prints
**Files:** Create `src/text/zipwrite.ts`, `src/text/clean.ts`; modify `src/services/prints.ts`, `src/paper/pdf.ts`, copy/print routes.
**Interfaces:** `writeZip(entries: {name, data: Buffer}[]): Buffer`; `cleanFile(ext, bytes): Promise<Buffer>`; `pdfOfFile(ext, bytes): Promise<Buffer | null>`.
- [ ] Tests: docx with `w:ins`, `w:del`, comments, creator, revision → clean copy has none and parses; xlsx props cleared; PDF info cleared; print uses the real PDF when LibreOffice is there, text fallback otherwise.
- [ ] Implement, commit.

### Task 4: Preview with tags, exact view, paragraph changes
**Files:** Create `src/services/preview.ts`, `src/routes/preview.ts`; modify `src/routes/ai.ts` (`POST /ai/rewrite`).
**Interfaces:** `GET /documents/:id/preview` → `{ kind:'tagged'|'none', paragraphs:[{ index, text, runs:[{text, change:'same'|'added'|'removed'}], by:{name, role, at, how} }], removed:[…] }`; `GET /documents/:id/pdf`; `POST /documents/:id/paragraphs {op:'replace'|'add'|'remove', index, text?, note?, viaAi?}` → new version.
- [ ] Tests: three versions by three people → each paragraph tagged by the version that brought it; a changed word shows added/removed; paragraph replace makes a new version and a history line "changed a paragraph (with AI)"; refused on a final-only or read-only paper.
- [ ] Implement, commit.

### Task 5: Search for the Chairman
**Files:** migration (version_texts), `src/services/texts.ts`, `src/routes/search.ts`, `src/tick.ts` (summaries).
- [ ] Tests: a word only in an old version is found and names that version; `exact=true` finds the phrase only; mail paged; a summary is written once per fingerprint when AI is on, never for Confidential.
- [ ] Implement, commit.

### Task 6: The morning page
**Files:** `src/routes/today.ts` (`GET /today`).
- [ ] Tests: came in (filed in the last day), went out (outward lines), changed (papers changed since yesterday), all within reach.
- [ ] Implement, commit.

### Task 7: The web app
**Files (office-ui):** `src/index.css` (ledger tokens), `src/screens/Document.tsx` (reading screen), `src/screens/Today.tsx`, top-bar search, `src/screens/Search.tsx`, menus and words.
- [ ] Tests per screen (RTL): preview tags show role and time; "As it goes out" has no tags; history panel; Send out; search box on every screen; Chairman lands on Today.
- [ ] Implement, commit.

### Task 8: Connections and edit access
**Files:** `src/routes/connections.ts` (OneDrive by account), `src/vault/graph.ts` (`editLink` for a person: sharing link).
- [ ] Tests against the pretend Microsoft; implement, commit.

### Task 9: The batch's checks
- [ ] `npm run check` both repos; break on purpose; security note; WHERE_WE_ARE; manual; push branches; deploy to staging and live; walk staging.
