# Chairman's Office app — where the build stands, and how to go on

Read this at the start of every sitting. **Keep it true:** change it at the end of every step.

## 1. In one minute

- **Batch 0, the foundation, is built** (3 December 2026, in a cloud session). It is Kitchen's Batch 0
  (`kitchen-server`, branch `feat/0-7-bench`), copied and renamed: schema `office`, logins `office_admin`
  and `office_app`, module id `office`, a role scoped to a Business where Kitchen has a kitchen.
- New in the foundation: a Business can be limited to named people (`Place.limited`, `namedIn`), and the
  roles are the office's own (staff, records owner, admin, Chairman, and the two trusts given by name).
- **Nothing is on GitHub.** The repositories do not exist there yet. Sri creates them, then the push.

## 2. What is in this repository

Branches: `main` = `development` (the README only) → `feat/batch-0`.

| Step | What it built |
|---|---|
| 0.1 to 0.7 | The foundation, as in Kitchen: checks, push guard, `GET /health`, PostgreSQL 16, the two logins, migrations, seeds, the copies of people, passes (RS256 only), row-level security, the catalogue, roles for a Business, the one route wrapper, the append-only history, settings over time, the bench clock and doors, a time limit on every request, the load harness |

## 3. This machine

- The cloud session has Node 22 and 24, **no Node 20**. Every check here ran on Node 22. The code uses
  nothing newer than Node 20. Run `npm run check` once on Node 20 on the laptop.
- The database is the machine's own PostgreSQL 16 (`npm run db:up` found Docker could not be used).

## 4. How Sri wants the work done

The same as Kitchen (`kitchen-server/docs/WHERE_WE_ARE.md`, section 4): batch by batch without waiting for
a go; one branch per batch, one commit per step; tests with the code, `npm run check` green before every
commit; flows and buttons first, the look later; plain, simple English; made-up data only.
Stop and ask before: a new library or tool, a real secret, a real mailbox or Microsoft account, and any
merge, tag, release or deploy.

## 5. What waits for a person

- **Sri:** create the two private repositories on GitHub and say their names; the Microsoft setup (its page
  ends in a handover sheet with the values this app needs); say yes or no to the tools of batches 7 and 13
  (PDF text, OCR, QR, PDF stamping).
- **Nihal, if this app is to join UOS:** the module id, and the same open questions as Kitchen's.
