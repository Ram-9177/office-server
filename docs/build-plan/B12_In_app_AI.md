# Batch 12 — In-app AI: prompt box, tag suggestions, change-note drafts

Built on 4 December 2026. What it is for: bringing bounded, cited AI helpers inside the app without ever leaking the Confidential room or storing model keys outside the server.

## What a person can do

- **Ask the office (`POST /ai/ask`, Search screen):** Ask a question in plain English; searches reachable non-Confidential papers, accessible mail threads, and non-Confidential register entries and replies with clickable numbered citations (or says `"No source found"` when nothing matches).
- **Suggest tags (`POST /ai/suggest-tags`, Inbox filing form):** Reads a waiting Inbox file and suggests its title, Business, Matter, kind of paper, date, reference number, and party — cached by fingerprint in `office.ai_cache` so repeated requests do not repeat model calls. The person still confirms before saving.
- **Draft change note (`POST /ai/summarise-changes`, Mark Final on Document):** Compares the latest working version against the previous version (plus tracked Word authors) to draft a 1-sentence change note inside Mark Final. Always refuses `confidential` documents (`404`).

## Configuration & provider architecture

- `src/ai/index.ts` provides a clean `AiClient` interface backed by deterministic offline `standinAiClient` by default, or live `openai` / `gemini` APIs via server-side `.env` variables (`AI_PROVIDER`, `AI_API_KEY`, `AI_MODEL`, `AI_BASE_URL`).
- Table `office.ai_cache` (`20261204120000_ai_cache`, protected by `office.protect_table` and campus RLS).
