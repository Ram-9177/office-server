# Batch 19 — the reason a paper leaves, since you last looked, side by side, the letterhead fit, voice: security note

Sri's asks, 6 December 2026: compare the latest version with any earlier one or another paper, side by
side, and take from it; print on any letterhead (loaded, or added there and then), fitted to it, with the
AI setting the alignment; a reason whenever a paper is downloaded, printed or shared; what changed since
last, and version by version; voice notes, perfect in many languages.

## What is new, and what guards it

- **A reason whenever a paper leaves** (`src/services/reasons.ts`): download, print on a letterhead,
  stamped print, mail and every share name one reason from the office's list (setting `share.reasons`,
  Admin → Settings) and a note of 3 to 300 letters. A reason not on the list is refused
  (`NO_SUCH_REASON`). Both are kept in the history with the act, and the paper's history says them in
  words ("Downloaded it, as Word — To the bank: SBI Guntur").
- **Since you last looked** (`office.paper_views`, `POST /documents/:id/seen`): one line per person and
  paper, the person's own only; never moved backwards, never past the newest version (tested). The preview
  takes `?since=<n>` and marks only what came after. A paper the person may not read answers "no such
  paper" to both.
- **Side by side with another paper** (`/compare?fromDoc=`): the other paper is checked with the same
  reach as the paper itself; one in a Business the person is not named for answers "no such paper"
  (tested). Bringing a paragraph in uses the existing paragraph change: a tracked change in the person's
  name and role, refused if the paragraph moved.
- **The AI about the two** (`/compare/ask`): only the connected AI; refused if either paper is
  Confidential and the admin has not allowed it (tested); it only answers.
- **Fitting to a letterhead** (`src/text/fit.ts`, `/fit-plan`, `/fit-look`): only alignment, table width,
  indents deeper than an inch and a page break at the start are touched. The words, their order and every
  other mark are kept: tests compare every word before and after. The AI's plan is used only when it
  names one of four alignments for every paragraph; otherwise the office's rules. A Confidential paper is
  planned by the rules and never sent (tested). The look writes nothing.
- **Voice** (`src/ai/voice.ts`, `src/routes/voice.ts`): the browser sends one plain WAV (16 kHz mono); the
  server checks its header and length (`voice.most_minutes`, default 5) before anything goes out. Heard
  by the office's own AI connection only: Gemini, or OpenAI's `gpt-4o-transcribe` then its chat model;
  with Claude connected, voice is off and the screen says so before anyone records. A Confidential paper's
  voice is refused unless the admin allowed the AI there. For dictation and questions no sound is kept.
  For a note the sound is in the vault (Records, or Confidential), never in the database; clips and notes
  are append-only; a note is kept only from the person's own recording on that same paper or Matter, and
  only once (the database's own rule, tested). The sound is played only to whoever may read the paper or
  reach the Matter.

## Tried against it (the code broken on purpose)

Server: a share that takes any reason; "since" marking everything; alignment ignored; a Confidential
paper's voice sent. All four caught; "since" only after its test was made stronger (an earlier change
that must stay unmarked). Web app: download without a reason; a changed alignment line ignored; the last
look not kept. All three caught, at the four sizes.

## Found and mended while building

- Two recordings by one person in the same instant got the same file name in the vault; the second was
  refused. Each now has its own name.
- The app login may not lock voice clips (it reads and adds only, as meant): the "only once" guard is the
  database's own unique rule.
- In the browser walk: a long paragraph in the alignment list widened the page on phones (a form group is
  as wide as its longest line by default); the banner "changed since you last looked" could miss on the
  first visit by reading the remembered answer; the link to the other paper and the top bar's search box
  were under 44 px. All mended and walked again at 360, 390, 1180, 1366 and 1440.

## Open

- Voice has never been tried against the real Gemini or OpenAI, nor with a real phone's microphone; only
  their documented formats. Needs a Gemini or OpenAI key on staging, and a try in Telugu, Hindi and mixed
  speech, before it is called perfect.
- Two different papers are paired paragraph by paragraph in order; where they share little, a pair may
  not belong together. Each "Use this wording" shows what it replaces; nothing changes without the click.
- The logo and the breadcrumb links are under 44 px (older parts): for the look pass.
- Node 20 is not in this cloud session: the checks ran on Node 22.
