# office-server: rules for any coding agent (Antigravity, Gemini, Claude)

This is the API of the Chairman's Office documents app. Batches 0 to 6 were built in Claude Code; the
rest is built in Antigravity from 3 December 2026. The rules did not change with the tool.

**Read these before you change anything, in this order:**

1. `CLAUDE.md`: the stack, the folders, the pass, row-level security, permissions, API habits, tests
   and Git. It is named for another tool, but every line of it applies to you.
2. `docs/WORKSPACE_RULES.md`: the ten laws, how a batch runs, when to stop and ask Sri, the branches.
3. `docs/WHERE_WE_ARE.md`: what is built, what waits, and for whom.
4. `docs/HANDOVER_ANTIGRAVITY.md`: how to pick up from here, and the batches that are left.
5. The batch's own file in `docs/build-plan/` once it exists; until then, its line in
   `docs/build-plan/00_Plan_on_one_page.md` and the plan `docs/Plan_Chairmans_Office_Document_System.md`.

@CLAUDE.md
@docs/WORKSPACE_RULES.md
@docs/WHERE_WE_ARE.md
@docs/HANDOVER_ANTIGRAVITY.md

## The ten rules that are broken most easily

1. One batch, one branch: `feat/batch-<n>`, cut from the batch before. Never commit or push to `main`,
   `development` or a `release/` branch. Never `--no-verify`. Never force-push.
2. Tests with the code; `npm run check` green before every commit (format, lint, types, all tests, and
   every migration on a brand-new empty database).
3. Every route goes through `route()` in `src/http/route.ts` with a permission. Only the files listed in
   `tests/http/routes-guard.test.ts` may add a route outside it.
4. Every table: in the `office` schema, `org_id` and `campus_id`, row-level security through
   `office.protect_table`. Add it to the pinned lists in `tests/db/` in the same commit.
5. A migration that has run is never edited. Fix with a new one.
6. Lists are paged. Inputs are checked with zod. Errors are a sentence an office assistant understands.
7. Never a new library without Sri's yes, named in the batch's pull request.
8. Made-up data only. No secret, key, password or `.env` in Git.
9. Never show a revision number or the word Final in the name of a copy for outside (law 7).
10. At the end of a batch: break the code on purpose with `scripts/dev/break.sh`, one change at a time,
    until every break is caught; walk the screens in a real browser at 390 and 1440 wide; write the
    batch's security note; make `docs/WHERE_WE_ARE.md` true again.

Write to Sri in plain, simple English, in short paragraphs. He is learning as he builds.
