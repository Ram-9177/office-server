# Batch 8 — who changed what: sessions, Word changes, compare versions

Built on 4 December 2026. What it is for: the plan, "Who changed what".

## What a person can do

- **Open to edit (`POST /documents/:id/open-edit`):** Records an editing session in `office.edit_sessions` and opens the vault's edit link when present.
- **See tracked changes inside Word (`GET /documents/:id/changes`):** Parses `<w:ins>` and `<w:del>` marks with author and date directly from `.docx` XML, with filter buttons per person and "As it will go out".
- **Compare any two versions (`GET /documents/:id/compare?from=&to=`):** Computes paragraph-level diffs (`same`, `changed`, `added`, `removed`) across versions (`v1..vN`), stamped copies (`rev:<id>`), or `working`, attributing session editors when Track Changes is off.

## Records and routes

`office.edit_sessions` (migration `20261204090000_changes`, `office.protect_table` + `office.append_only`).

| Route | Permission |
|---|---|
| `POST /documents/:id/open-edit` | `office.document.edit` (staff, records owner) |
| `GET /documents/:id/changes`, `GET /documents/:id/compare` | `office.document.view` (staff, records owner, Chairman) |
