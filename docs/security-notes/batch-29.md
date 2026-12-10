# Batch 29 — an end-to-end security check (10 December 2026)

What was checked, in both repositories:

| Area | Found | Done |
|---|---|---|
| Packages (`npm audit`, with and without dev tools) | No known holes | Nothing to do |
| Sign-in: hashing (scrypt), lockout after five wrong tries, the same answer for every "no", rate limit per address | Sound | Nothing to do |
| Passes: in memory only, 401 on old passes after sign-out, reset or switch-off | Sound | Nothing to do |
| Reset links: hashed, used once, 30 minutes, 3 an hour, the office's own address, token cleared from the address bar | Sound | Nothing to do |
| **A mailed first password never ran out** | A password left unread in a mailbox worked forever | It now runs out after `signin.first_password_days` (default 7, 1 to 90), logged as `first_expired` |
| **Well-known passwords were allowed** (`password123`, `Welcome@123`, `1234567890`) | Passed the length rule | Refused: only digits and signs, or a well-known word with digits and signs added |
| Unsafe HTML in the web app (`dangerouslySetInnerHTML`, `eval`) | None | Nothing to do |
| Security headers (CSP, HSTS, frame, nosniff, referrer, permissions) | In every location | Nothing to do |
| **An admin login could work with a password alone** | The office holds confidential papers | Since 1.3.1 by the office's choice (setting signin.admin_needs_authenticator, off by default; Sri, 10 Dec): a login that can give logins, people or roles must set up an authenticator; until then only "Your sign-in" answers (403 `AUTHENTICATOR_NEEDED`), and the web app takes the admin there |
| **nginx named its version, and would serve a hidden file in the web folder** | Both sites | `server_tokens off`; any `/.something` answers 404, except `.well-known` for certificates |

Still open, for a person:

- Live behind CloudFront: set `OFFICE_PROXIES=2` and lock the server to CloudFront (deploy/CLOUDFRONT.md, step 7). Until then, the per-address sign-in limit counts CloudFront's addresses.
- Each admin sets up an authenticator app at the first sign-in after this release (the app asks).
- A first password still travels by email: the change at first sign-in and the new 7-day limit are the guard.
