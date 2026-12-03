## Goes into

- [ ] `development` — a step (the usual case)
- [ ] `release/<x.y.z>` — a fix while a release is being tested
- [ ] `main` — a release or a hotfix only

## Step

Step <x.y> — <title> · Workflow <K1-xx> in the Office BRD v3

## What changed

-

## Edge cases

- Covered by a test (IDs):
- Proposals built (IDs):
- Waiting for another team (IDs, and the team):

## How it was tested

- Database the tests ran on (from step 0.2): Docker PostgreSQL 16 / the machine's own PostgreSQL 16
- Sri's hand test: on the laptop / by pictures, in a cloud session

## Checklist

- [ ] The base branch is right (a step never goes into `main`)
- [ ] Tests written first, seen failing, now green
- [ ] Every edge case of this step has its test, or is listed above as waiting
- [ ] `npm run check` green (lint, type check, tests, migrations on an empty database)
- [ ] The BRD example gives the BRD's numbers; every "done when" line passes
- [ ] Permissions: right role allowed; other role refused; right role in another office refused
- [ ] Row-level security: another organisation and another campus see nothing
- [ ] From step 1.4: this step's clocks are registered; turns open and close with their acts; clock tests green
- [ ] Security note added in `docs/security-notes/`, with the load test numbers
- [ ] Migrations only added, none edited
- [ ] No secrets, no real data, no library outside Nihal's list
