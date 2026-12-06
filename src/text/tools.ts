import { execFile } from 'node:child_process';
import { constants } from 'node:fs';
import { access, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { extractText, MOST_BYTES, MOST_TEXT, type TextRead } from './extract';

/**
 * The words of PDFs, scans, photos and old Office files (the plan, "OCR and conversion": Tesseract and
 * LibreOffice on the server). These are programs installed on the machine, not npm libraries:
 *
 * - `pdftotext` (Poppler) reads the text a PDF already holds;
 * - `pdftoppm` (Poppler) turns the pages of a scanned PDF into pictures, and `tesseract` reads them;
 * - `tesseract` reads a photo or a scan (PNG, JPEG, TIFF);
 * - `soffice` (LibreOffice) turns an old .doc, .xls or .ppt into its new form, which the readers of
 *   batch 5 then read.
 *
 * Each runs with no shell, in a fresh folder that is removed after, with a time limit and a limit on
 * what it may print. A program that is missing, too slow or fails makes the file "failed" or "no reader":
 * the paper is still found by its title and tags.
 */
export interface TextTools {
  pdftotext?: string;
  pdftoppm?: string;
  tesseract?: string;
  soffice?: string;
  /** The languages Tesseract reads, as it names them: `eng`, `hin`, `tel`. */
  languages: string[];
}

export const NO_TOOLS: TextTools = { languages: [] };

/** Kinds of file that need a program, and so are read after the act, never inside it. */
export const HEAVY = new Set(['pdf', 'png', 'jpg', 'jpeg', 'tif', 'tiff', 'doc', 'xls', 'ppt']);
const PICTURES = new Set(['png', 'jpg', 'jpeg', 'tif', 'tiff']);
const OLD_OFFICE: Record<string, string> = { doc: 'docx', xls: 'xlsx', ppt: 'pptx' };

/** At most this many pages of a scan are read by OCR. */
export const MOST_OCR_PAGES = 20;
/** Below this many letters a page, a PDF is taken to be a scan and read by OCR. */
const LETTERS_A_PAGE = 25;
const SECONDS = 120;

let current: TextTools = NO_TOOLS;
/** Set once at start, from what the machine has. Tests set it too. */
export function useTextTools(tools: TextTools): void {
  current = tools;
}
export const textTools = (): TextTools => current;

/** Can this kind of file be read with the programs this machine has? */
export function canRead(ext: string, tools: TextTools = current): boolean {
  const kind = ext.toLowerCase();
  if (kind === 'pdf') return tools.pdftotext !== undefined;
  if (PICTURES.has(kind)) return tools.tesseract !== undefined && tools.languages.length > 0;
  if (kind in OLD_OFFICE) return tools.soffice !== undefined;
  return false;
}

function run(file: string, args: string[], cwd: string): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      file,
      args,
      {
        cwd,
        timeout: SECONDS * 1000,
        maxBuffer: MOST_TEXT * 4,
        env: { PATH: process.env.PATH ?? '', HOME: cwd, OMP_THREAD_LIMIT: '1' },
      },
      (err, stdout) => (err === null ? resolve(stdout) : reject(new Error(err.message))),
    );
  });
}

const ocr = async (tools: TextTools, picture: string, cwd: string): Promise<string> =>
  run(tools.tesseract ?? 'tesseract', [picture, 'stdout', '-l', tools.languages.join('+')], cwd);

const tidy = (text: string) => extractText(Buffer.from(text, 'utf8'), 'txt');

/**
 * The words of a heavy file, with the programs given. Never throws: a file it cannot read says so.
 * `ocr` means some or all of the words were read from pictures, so they may hold mistakes.
 */
export async function readWithTools(
  bytes: Buffer,
  ext: string,
  tools: TextTools = current,
): Promise<TextRead & { ocr: boolean }> {
  const kind = ext.toLowerCase();
  if (!canRead(kind, tools)) return { state: 'no_reader', text: '', ocr: false };
  if (bytes.length > MOST_BYTES) return { state: 'too_big', text: '', ocr: false };
  const dir = await mkdtemp(path.join(tmpdir(), 'office-text-'));
  try {
    const input = path.join(dir, `in.${kind}`);
    await writeFile(input, bytes);

    if (kind in OLD_OFFICE) {
      await run(
        tools.soffice ?? 'soffice',
        [
          `-env:UserInstallation=file://${dir}/profile`,
          '--headless',
          '--convert-to',
          OLD_OFFICE[kind] ?? 'docx',
          '--outdir',
          dir,
          input,
        ],
        dir,
      );
      const made = path.join(dir, `in.${OLD_OFFICE[kind] ?? 'docx'}`);
      return { ...extractText(await readFile(made), OLD_OFFICE[kind] ?? 'docx'), ocr: false };
    }

    if (PICTURES.has(kind)) {
      const read = tidy(await ocr(tools, input, dir));
      return { ...read, ocr: read.state === 'read' };
    }

    // A PDF: its own text first; if a page holds almost none, it is a scan, and is read by OCR.
    const own = await run(
      tools.pdftotext ?? 'pdftotext',
      ['-layout', '-enc', 'UTF-8', input, '-'],
      dir,
    );
    const pages = Math.max(1, own.split('\f').length - 1);
    const letters = own.replace(/\s/g, '').length;
    if (
      letters >= LETTERS_A_PAGE * pages ||
      tools.pdftoppm === undefined ||
      tools.tesseract === undefined ||
      tools.languages.length === 0
    ) {
      return { ...tidy(own), ocr: false };
    }
    await run(
      tools.pdftoppm,
      ['-r', '200', '-gray', '-png', '-l', String(MOST_OCR_PAGES), input, path.join(dir, 'page')],
      dir,
    );
    const pictures = (await readdir(dir)).filter((name) => /^page-\d+\.png$/.test(name)).sort();
    const words: string[] = [];
    for (const picture of pictures) words.push(await ocr(tools, path.join(dir, picture), dir));
    const read = tidy(`${own}\n${words.join('\n\n')}`);
    return { ...read, ocr: read.state === 'read' };
  } catch {
    return { state: 'failed', text: '', ocr: false };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** Finds the programs on this machine's PATH, and the languages Tesseract knows. */
export async function findTextTools(wanted: string[] = ['eng', 'hin', 'tel']): Promise<TextTools> {
  const find = async (name: string): Promise<string | undefined> => {
    for (const dir of (process.env.PATH ?? '').split(path.delimiter)) {
      if (dir === '') continue;
      const full = path.join(dir, name);
      try {
        await access(full, constants.X_OK);
        return full;
      } catch {
        // not here
      }
    }
    return undefined;
  };
  const tools: TextTools = {
    pdftotext: await find('pdftotext'),
    pdftoppm: await find('pdftoppm'),
    tesseract: await find('tesseract'),
    soffice: (await find('soffice')) ?? (await find('libreoffice')),
    languages: [],
  };
  if (tools.tesseract !== undefined) {
    try {
      const listed = await run(tools.tesseract, ['--list-langs'], tmpdir());
      const known = new Set(listed.split('\n').map((line) => line.trim()));
      tools.languages = wanted.filter((lang) => known.has(lang));
    } catch {
      tools.languages = [];
    }
  }
  return tools;
}
