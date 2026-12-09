# Changelog

## 1.2.0 — 9 December 2026

- The admin adds a person with a name, an email and a mobile. The email becomes the login name, and the
  login name and first password go to that email. People sign in with their email and password.
- "Forgot your password?" sends a link by email, good for 30 minutes and used once.
- A mobile number is kept on each person (10 to 15 digits).
- Emailed links use the office's own address (`OFFICE_URL`). Mail needs the Power Automate flow to send
  notices with no attachment.

## 1.1.0 — 6 December 2026

- Everyone except the admin has the same features (Sri's ruling). The Confidential room, the Chairman's
  mailbox and limited Businesses stay given by name; only the admin limits a Business or opens it.
- Mark Final is refused while a paper holds suggestions nobody accepted; marks inside the office start at
  the current Final; a paper's history shows each act at once.
- The look of the whole app (ClearTax-like, light only), the AI in the top bar, the paper on its canvas,
  Today's real totals; the Chairman greeted by his title; 44 px links; one main on every screen.
- Staging fills itself with a working fortnight as every role (staging only, never live).
- npm audit at 0.

## 1.0.0 — 6 December 2026

The first release of the Chairman's Office app (office-server and office-ui carry the same number).

- Batches 0 to 14: the office's papers, Businesses and Matters, versions and Final stamps, the inward and
  outward registers, search, sign-in, print with a code, mail, Microsoft 365 (OneDrive) and the AI door.
- Batches 15 to 18: people in the app, setup and connections from the app, live and staging, Word saves
  every minute, each paper's history, the ledger preview, mail from Microsoft and more accounts.
- Batch 19: a reason for every download, print and share; changes since you last looked; side by side;
  letterhead printing fitted by the AI; voice notes (off with Claude).
- Batch 20: AI picked by level (Low, Medium, Top, Topmost) with its cost.
- Batch 21: signing out ends every sign-in; limits on sign-in, calls and costly work; daily and monthly AI
  caps; security headers; CloudFront in front.

Before this release reaches live behind CloudFront, live's `.env` must hold `OFFICE_PROXIES=2`.
