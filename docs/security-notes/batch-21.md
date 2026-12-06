# Batch 21 — security against the twenty-point list, and CloudFront (6 December 2026)

Sri's list of 6 December, point by point. "Built" means this batch added it; "Was there" means an
earlier batch did and this batch checked it.

| # | Point | Verdict | Evidence |
|---|---|---|---|
| 1 | Secret keys out of the frontend | Was there | The web app's build holds only the API address. AI and Microsoft keys are pasted in Admin → Connections, sealed on the server, never sent back (batch 16) |
| 2 | `.env` out of Git and public folders | Was there | `.gitignore` in both repos; nginx serves only `dist/`; the keys folder is mode 600 |
| 3 | Git history scanned for secrets | Checked | `git log -p` of both repos searched for keys, passwords and private-key headers: only test strings and the made-up dev pass |
| 4 | Rotate exposed keys | Nothing exposed | No real key was ever in Git or a chat. The practice key pair is made afresh per machine |
| 5 | Permission on the server, every request | Was there | `route()` checks a permission on every route; a test lists every route and fails on one without a check |
| 6 | Never trust ids, roles or prices from the browser | Was there | Who comes only from the checked pass; the role header is checked against the person's own live roles; no prices |
| 7 | Users cannot see each other's data | Was there | Row-level security forced on all 45 tables, plus reach checks; tests with two organisations, two offices and limited Businesses |
| 8 | Database and file storage locked down | Was there | The app login cannot change tables or bypass RLS; the vault is the office's own OneDrive and the S3 backup bucket is upload-only for the server |
| 9 | Admin actions protected when called directly | Was there | Admin acts need admin permissions on the server, not a hidden button; tests call them with other roles' passes |
| 10 | Login, logout, password resets | **Built** | Signing out now ends every pass the person holds (`/me/sign-out`); a password change ends every other pass; an admin's reset or switch-off signs the person out everywhere. Tests in `tests/routes/security-21.test.ts` |
| 11 | Rate limits | **Built** | Sign-in and first setup: 20 tries per 10 minutes per address. Every person: 600 calls a minute; AI, research, print, mail and upload: 40 a minute. `429` with Retry-After |
| 12 | AI budget caps | **Built** | Each AI call is counted (`office.ai_uses`, append-only). A person's day (`ai.daily_per_person`, 150) and the office's month (`ai.monthly_office`, 4,000) are settings; past them the AI says so and nothing is spent. A refused call is not counted |
| 13 | Inputs validated on the server | Was there | zod on every body, query and id |
| 14 | Safe queries | Was there | Knex bindings only; no SQL is built from text a person typed |
| 15 | User content cannot run scripts | **Built** | The web app has no raw HTML; files go out as attachments with nosniff. New: a Content Security Policy allowing only the app's own scripts (the one inline script moved to a file), no framing, plus HSTS, Referrer-Policy and Permissions-Policy, on every nginx location. A test checks both site files |
| 16 | File types and sizes | Was there | Programs refused, empty files refused, 100 MB at most, voice clips 10 MB |
| 17 | Payments verified on the server | Not applicable | The app takes no payments |
| 18 | Debug off, no secrets in errors or logs | Was there | `NODE_ENV=production`; a failure answers a plain sentence and code; logs never hold passes, passwords or file contents |
| 19 | Backups and a restore test | Was there | Nightly dump, a copy in S3 with Object Lock, a weekly restore check, daily disk snapshots |
| 20 | Test with two accounts, and without signing in | Was there, and run again | Every route's tests use a second person, another office and no pass. The browser walk of this batch signed in as two people and signed one out |

## CloudFront

`deploy/CLOUDFRONT.md`: the distribution in front of the live and staging sites, `/api/*` never cached,
an origin secret header checked by nginx (`deploy/nginx-origin-check.conf.example`, the secret only on
the server), the security group open to CloudFront's prefix list only, `OFFICE_PROXIES=2` so the
sign-in limit counts real addresses, and AWS WAF as an option.

## Deliberate breaks

| Break | Caught by |
|---|---|
| Remove the `passes_valid_from` check in the transaction | sign-out, password change and switch-off tests |
| Skip `spendAi` when a person is given | the daily and monthly cap tests |
| Count a refused AI call | "a refused use is not counted" |
| Drop the costly limiter | the per-person limit test |
| Drop the security-header include from a location | `tests/deploy-headers.test.ts` |
| Put an inline script back in `index.html` | the web app's build test |

## Left

- Rate limits are kept in the server's memory: two server processes would each count apart. One runs today.
- The CloudFront steps need Sri at the AWS console; nothing here has been tried on the real distribution.
- Deep research can take longer than CloudFront's 60 seconds: ask AWS for 180, or it shows "try again".
