# Changelog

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
