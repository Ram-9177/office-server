# Batch 4 — the registers, and where each final went

Built on 3 December 2026. What it is for: the plan, "Register" and "Where each final went".

## What a person can do

- **Write a line** in the inward or the outward register: the day, who it came from or went to, the
  subject, how it travelled, and (if they have them) the other side's number, who took it, the proof, a
  due day and where the paper is kept. A line may name a paper of the app, or none.
- **Record where a final went**, from the paper's file card: receiver, day, how, who took it, their
  number, the proof. The outward line is written by that same act.
- **Add what is learnt later** to a line: their number, the proof, the due day, where it is kept.
- **Strike a wrong line**, with a reason. Whoever wrote it, or the records owner.

## The rules

1. The app gives the number: `IN/2026-27/0001`, `OUT/2026-27/0001`. It runs per office through India's
   financial year (April to March), by the day the line is **written**. Two people at once get two numbers.
2. A number is never used twice. A struck line keeps its number and stays in the register, struck.
3. A line is never removed, and only the four "learnt later" things can change. The database refuses the rest.
4. The day a paper came or went cannot be in the future. A final cannot have gone before it was stamped.
5. A withdrawn stamped copy went nowhere. A copy that **has** gone out cannot be withdrawn: mark a
   correction Final and send that.
6. A line of a limited Business shows only to the people named. A line about a paper of the
   Confidential room shows only to the people named for that room.
7. The file card lists, under each final, where it went; and says who holds which final. A receiver who
   still holds an old one is flagged until the current one goes to them. Two spellings of a receiver
   count as one only when they differ in capitals or spaces.
8. Nothing new goes in under a closed Business.

## Records

`office.register_entries`, `office.register_counters` (migration `20261203130000_registers`).

## Routes

| Route | Permission |
|---|---|
| `GET /register` (paged; `direction`, `year`, `businessId`, `documentId`, `q`) | `office.register.view` |
| `POST /register` | `office.register.add` |
| `PATCH /register/:id` | `office.register.add` |
| `POST /register/:id/strike` | `office.register.add`; another person's line needs `office.register.strike` |
| `POST /revisions/:id/went` | `office.submission.record` |

## Not in this batch

- The outward register filling itself from sent mail (batch 9, mail).
- A printed register, and export to Excel (needs a yes for the Excel library).
- Reminders for a due day (needs the tick; with batch 10).
- The financial year and the number's shape are fixed in the code, not settings yet.
