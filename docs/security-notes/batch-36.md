# Batch 36 — a fuller Word in the app (11 December 2026)

Sri: "some of word main features missing in this that also add and also make the more full layout of
the word as well so that if they work on the single they can work more efficiently."

## What was built

| Part | Kept in the Word file |
|---|---|
| Strikethrough, superscript (Ctrl+.), subscript (Ctrl+,) | `w:strike`, `w:vertAlign` |
| Text colour, from Word's standard colours | `w:color` |
| Highlighter: Word's own highlight colours as Word's highlight, any other colour as shading | `w:highlight`, `w:shd` |
| The font: Calibri, Arial, Times New Roman, Cambria, Georgia, Verdana, Nirmala UI (Telugu, Hindi) | `w:rFonts` |
| Line spacing 1, 1.15, 1.5, 2; indent in half-inch steps (a list moves a level instead) | `w:spacing w:line`, `w:ind w:left` |
| Clear formatting, symbols (₹ © ® ™ § ° ± × ÷ – — … • ✓), today's date | — |
| The ribbon (Home, Insert, Layout, View; Undo and Redo always), find and replace (Ctrl+F, Ctrl+H, match case, replace all), the navigation pane, the status bar (words, characters, zoom 50 to 200 %), full screen (Esc leaves), spell check in Indian English | — (screen only) |

No new library. The text-style parts were already installed with Tiptap; superscript, subscript,
indent, line spacing and find and replace are our own small pieces (`office-ui/src/screens/word.ts`).

## What guards it

| Threat | Guard |
|---|---|
| CSS or a script riding in on a colour or a font | On the server, a colour is `#` and six figures and nothing else. A font is one of seven names, a line spacing one of four and an indent 0 to 8. Anything else is refused before a file is written. Tested: a colour by name, a colour holding CSS, `url(…)` and an unknown font are each refused. |
| A paste that the server then refuses, losing the person's work | Pasted colours, fonts, line spacing and font sizes are made to fit those lists, or dropped, before they reach the paper. |
| A Word file from outside with odd parts | Only the offered fonts are kept, and Word's highlight names are read as their colours. An "exact" line height is left alone, never guessed. The guarded XML reader is unchanged. |
| Find and replace changing more than asked | Replace changes the one place chosen; Replace all works from the last place to the first, so the places still ahead do not move. Nothing is saved until Save. |

## Found and fixed

- **Pasting coloured text could not be saved** (since Batch 32). A pasted span with only a colour
  brought an empty font size, and the server refused the save ("A font size is a number of
  points"). Found in the real-browser walk. Font sizes from a paste are now made to fit the sizes
  offered (16px becomes 12pt) or dropped. Tested.
- **Replace skipped a place.** After replacing one place, it went on to the place after the next.
  It now chooses the next place. Found in the walk. The test fails without the fix.
- **One `h1` on the screen:** a paper's own Heading 1 is an `h1` inside the paper. The screen keeps
  one title of its own; the tests count that one. This has been so since Batch 32. Say if the
  paper's headings should be drawn another way.

## Tests

- Server: 15 new (`tests/editor/word-features.test.ts`): the shape, what is written, what comes
  back, a second round trip that changes nothing, Word's highlight names and shading, spacing and
  indent from a Word file, and eight refusals. 1,037 in all, green.
- Web app: 27 new (`tests/Word.test.tsx`, most run at each of the four sizes), plus the ribbon in
  the earlier editor tests.
- The code broken on purpose eleven ways: all eleven caught.

## The end-to-end check (real browser, real API, real Word files and LibreOffice)

41 checks, all passed. In the browser:

- Strikethrough, a colour, bold, the highlighter, Times New Roman, 1.5 spacing, an indent, a
  superscript typed with Ctrl+., a ₹ symbol and today's date were put on real words and saved.
- The Word file read back through the server held each one. The page LibreOffice printed from it
  showed them all, set in the Times New Roman stand-in.
- Find and replace: four places found and marked; with Match case, no "Rent" with a capital.
  Replacing one chose the next place; closing took the marks off.
- The navigation pane listed both headings, and a click put the cursor on one.
- Zoom made the words bigger. Full screen filled the window, and Esc left it.
- Pasted HTML with an rgb colour, Arial, an unknown font and 150 % spacing saved without a refusal:
  the colour was kept, and the unknown font dropped with its words kept.
- At 1440, 1366, 1180, 390, 360, 820, 1024 and 1280 wide, nothing ran off the side on any tab, and
  every tap target in the ribbon and status bar was at least 44 px.

## Not built (for Sri to decide)

- Links: left out since Batch 32 on purpose. They can be added with only `https://` allowed, checked
  on the server.
- Word comments, and tracked changes made inside the editor. The trace of Batch 35 shows changes;
  Word's own comments would be a batch of their own.
- Real page-by-page pagination on screen. Page breaks show where they fall, and the print side
  (Batch 35) shows the true pages.
