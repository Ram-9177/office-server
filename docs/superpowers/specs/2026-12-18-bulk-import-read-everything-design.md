# Bring in the old files: read everything, sort it, one search — design

Agreed with Sri on 17 and 18 December 2026. Batch 37.

## Why

The office has 309 GB or more of old files, of every kind: Word, PDF, Excel, PowerPoint, scans, photos,
and some video and audio. Today they sit in folders nobody can search. Sri wants them in the office's
OneDrive, read file by file, every word findable from **one search bar** (by what is inside a file, not
only its name), and sorted into the right Business and Matter. It may take as long as it takes; people
must see its progress.

## Goals

- Sri uploads the old data himself into the office account's OneDrive **Legacy** folder, keeping his
  folder names (the OneDrive app on a computer, which resumes; never through the app's own upload).
- The app takes stock of every file without opening it, then reads each one fully in the background, one
  at a time, and never twice.
- Every kind of file gives what it can to search: its words, its OCR, or (a photo with no words) a short
  description written by the AI.
- The AI groups related files and proposes a Business and a Matter for each group; **a person confirms**
  each group, and only then are the files moved inside OneDrive into those folders.
- One search bar finds any file by its name, its folder, its words or its description.
- Progress bars, on a page of its own and as a line on Today, for every stage.
- The same works for a smaller batch: a zip or a folder dropped in the app ("Bring in many").

## Non-goals

- Reading video and audio for their words (name, folder, date, size only; a later batch may add it).
- Moving anything into the Confidential room by itself.
- Editing or renaming the old files' contents.

## Anti-goals (a failure even if it works)

- The AI files anything without a person's yes (Claude's safeguard, workspace rules).
- The server slows down for people while the import runs.
- A file read or downloaded twice, or filed twice (twins).
- A Confidential paper sent to the AI.
- The server's disk or memory filling with downloaded files.
- An AI bill nobody expected.

## Constraints

- The live server is small: AWS t4g.small, 2 GB of memory, a modest disk. Work goes **one file at a
  time**, on the existing once-a-minute heartbeat, with a time box per beat, so people come first.
- A file is fetched from OneDrive, read, and let go. Nothing stays on the server's disk.
- Files over the reading limit (`MOST_BYTES`, 25 MB today) are listed and searchable by name, folder and
  date, not opened; the limit becomes a setting (law 10).
- The scanned-PDF page limit (`MOST_OCR_PAGES`, 20) and the text cut (`MOST_TEXT`) become settings, with
  higher defaults for the import (all pages; a larger cut).
- The AI's daily and monthly caps (Batch 21) also cover the import. When a cap is reached the AI stages
  pause and the page says so; reading goes on.
- Microsoft 365 must be connected (it is not yet on live).
- No new npm package. Two Ubuntu packages, widely used and maintained, installed by the deploy scripts:
  `libheif-examples` (iPhone .heic photos) and `imagemagick` (.webp, .gif, .bmp and other pictures to
  PNG for OCR and the AI). Each is checked against Sri's rule before it is added.

## Approaches considered

1. **In the server, on the heartbeat, a queue table (chosen).** No new service, no new tool; slow on the
   small server but safe, and it carries on after a restart. Sri's words: "take time, file by file."
2. A separate worker service on the same machine. Faster to tune, but a second program to deploy,
   watch and keep in step; not worth it for a one-off import.
3. A bigger server for the import week. Faster (days, not weeks), costs about ₹2,000 to ₹5,000; it is
   an option Sri can still take at any time with approach 1, by changing the machine's size.

## The stages

1. **Take stock.** Walk the Legacy folder through Microsoft's list of changes (`vault.changes`, already
   used by the sync), writing one row per file: path, name, type, size, date, OneDrive's own content
   hash. No download. Twins are found here from OneDrive's hash, without opening anything.
2. **Read.** For each file, in this order: files with text (Word, Excel, PowerPoint, PDF with text,
   text, mail, OpenOffice); then scans and photos by OCR (English, Hindi, Telugu); then photos with no
   words, described by the AI; then video and audio (nothing to read; marked done).
3. **Propose.** The AI groups related files (the folder path weighs most, then the words) and proposes
   a Business, a Matter (existing, or a new one it names), a title and a date for each group, with how
   sure it is. Unsure groups go to **Needs a person**.
4. **Confirm and file.** A person with `office.legacy.manage` sees the groups, moves a file between
   groups, changes the Business or Matter, and presses **File these**. The app makes the papers and moves
   the files inside OneDrive (no new upload), and writes history (who confirmed, when, which group).
5. **Search** works from the first file read: the one search bar already searches titles, tags, words
   and registers; it gains the folder path, the photo descriptions, and the Legacy files not yet filed.

## New kinds read

| Kind | How |
|---|---|
| .odt .ods .odp, .rtf, .wpd | LibreOffice to the new form, then the existing readers |
| .eml | our own code: subject, from, to, date, body; attachments read as files of their own |
| .msg | LibreOffice where it can; otherwise name and date only (said on the file card) |
| .zip | our own zip reader (Batch 5): each file inside listed and read as a file of its own |
| .heic | `heif-convert` to JPEG, then OCR and the AI |
| .webp .gif .bmp and others | ImageMagick to PNG, then OCR and the AI |
| scanned PDF | every page (the page limit is a setting) |
| video, audio | name, folder, date, size |

## The progress page (Admin → Old files)

```
Old files                                            Started 18 Dec · 84,210 files · 309 GB
Taking stock   ██████████████████████████  84,210 of 84,210        done
Twins set aside                                   6,402
Reading        ████████░░░░░░░░░░░░░░░░░░  21,880 of 77,808  28 %  about 19 days left
  Words found 18,120 · OCR 3,104 · Described 656 · Too big 412 · Could not read 38
Proposing      ███░░░░░░░░░░░░░░░░░░░░░░░   1,920 groups
Filed          █░░░░░░░░░░░░░░░░░░░░░░░░░     310 groups · 4,870 files
AI this month  ₹3,140 of ₹10,000 cap
[ Pause ]  [ See groups to confirm (1,610) ]  [ Needs a person (204) ]  [ Could not read (38) ]
```

A line on Today: "Old files: 28 % read, 1,610 groups waiting for you."

## Data

New tables in `office`, each with row-level security: one row per import (state, counts, started,
paused); one row per file found (path, name, type, size, OneDrive item id, OneDrive hash, twin of, read
state, words or description, group); one row per proposed group (business, matter, title, date, how
sure, state, confirmed by and when). Words go into the same search the papers use.

## Settings (law 10)

`import.most_bytes`, `import.most_ocr_pages`, `import.most_text`, `import.files_a_beat`,
`import.seconds_a_beat`, `import.describe_photos` (on), and the AI caps already there.

## What is left to the builder

The exact table and column names; how the heartbeat time box is measured; the estimate of time left
(from the last hour's pace); the order of the AI's grouping prompt; the screen's layout within the
Desk look; tests for each kind of file with made-up files, and a load measure with a made-up set of
10,000 files.

## Sri's calls

- The old data goes into OneDrive's Legacy folder by Sri, not through the app.
- Photos with no words are described by the AI, with a switch to turn it off (Option 1).
- File by file, as long as it takes, with progress bars.

## Claude's calls (correct any)

- Approach 1: the heartbeat and a queue, no new service.
- Twins found from OneDrive's own hash, before any download.
- Video and audio: listed only, not read, in this batch.
- Confirming is per group, by anyone with `office.legacy.manage` (the records owner and the admin today).
- The two Ubuntu packages above; no new npm package.
