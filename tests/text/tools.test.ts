import { readFileSync } from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { canRead, findTextTools, readWithTools, type TextTools } from '../../src/text/tools';

/**
 * The programs of the machine: Tesseract (OCR), Poppler (PDFs) and LibreOffice (old Office files).
 * The files in `real/` were made by other programs: a picture with Pillow, a scanned PDF of it, a text
 * PDF and an old Word 97 file by LibreOffice. A machine without a program skips its test and says so.
 */
let tools: TextTools;
const file = (name: string) => readFileSync(path.join(__dirname, 'real', name));
beforeAll(async () => {
  tools = await findTextTools();
});
const has = (key: keyof TextTools) => () => tools[key] === undefined;

describe('reading with the machine’s programs', () => {
  it('a photo or a scan, by OCR, flagged as OCR', async (ctx) => {
    if (has('tesseract')()) ctx.skip();
    for (const name of ['scan.png', 'scan.jpg']) {
      const read = await readWithTools(file(name), name.split('.')[1] ?? '', tools);
      expect(read.ocr, name).toBe(true);
      expect(read.state, name).toBe('read');
      expect(read.text.toLowerCase(), name).toContain('sanction of the hostel loan');
      expect(read.text.toLowerCase(), name).toContain('eighteen months');
    }
  });

  it('a PDF that holds its text: read as it is, not by OCR', async (ctx) => {
    if (has('pdftotext')()) ctx.skip();
    const read = await readWithTools(file('text.pdf'), 'pdf', tools);

    expect(read).toMatchObject({ state: 'read', ocr: false });
    expect(read.text).toContain('The pangolin committee approved the canteen budget.');
  });

  it('a scanned PDF with no text of its own: its pages are read by OCR', async (ctx) => {
    if (has('pdftoppm')() || has('tesseract')()) ctx.skip();
    const read = await readWithTools(file('scanned.pdf'), 'pdf', tools);

    expect(read.ocr).toBe(true);
    expect(read.text.toLowerCase()).toContain('twelve crore');
  });

  it('an old Word 97 file: turned into a new one by LibreOffice, then read', async (ctx) => {
    if (has('soffice')()) ctx.skip();
    const read = await readWithTools(file('old-word-97.doc'), 'doc', tools);

    expect(read).toMatchObject({ state: 'read', ocr: false });
    expect(read.text).toContain('Minutes of the board meeting held in 2019.');
  }, 60_000);

  it('a broken file, or one with no program, never throws: it says so', async () => {
    expect(await readWithTools(Buffer.from('not a pdf at all'), 'pdf', tools)).toMatchObject({
      state: expect.stringMatching(/failed|empty|no_reader/) as string,
    });
    expect(await readWithTools(file('scan.png'), 'png', { languages: [] })).toMatchObject({
      state: 'no_reader',
    });
    expect(canRead('pdf', { languages: [] })).toBe(false);
    expect(canRead('docx', tools)).toBe(false);
    expect(await readWithTools(Buffer.alloc(25_000_001), 'pdf', tools)).toMatchObject({
      state: tools.pdftotext === undefined ? 'no_reader' : 'too_big',
    });
  });

  it('nothing typed into a file name reaches a shell', async (ctx) => {
    if (has('pdftotext')()) ctx.skip();
    // The kind of file is the only part of a name that reaches a program, and it is checked first.
    expect(await readWithTools(file('text.pdf'), 'pdf; rm -rf /', tools)).toMatchObject({
      state: 'no_reader',
    });
  });
});
