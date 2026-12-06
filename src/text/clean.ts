import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { PDFDocument, PDFName } from 'pdf-lib';
import { textTools } from './tools';
import { makeZip, readZip, ZipError } from './zip';

/**
 * A clean copy for outside (Batch 17, law 7): what leaves the office carries the paper's words and
 * nothing of the office's own. Word's tracked changes that nobody has accepted are left out (Sri, 5
 * Dec: "not agreed, won't add it; it is the user's choice only"): added words go, deleted words come
 * back, so the copy says what the paper said before the suggestions. To send them, a person accepts
 * them first, in Word or with "Accept them" in the app. Its comments are removed; Word, Excel and PowerPoint lose the names saved inside
 * them (author, last saved by, company, manager), the revision count and custom properties; a PDF loses
 * its author, creator, producer, title and comment notes. The stored file is never touched: this works
 * on a copy of its bytes.
 */
const OFFICE_KINDS = new Set(['docx', 'docm', 'xlsx', 'xlsm', 'pptx', 'pptm']);
const EMPTY_PROPS =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/custom-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes"/>';

export async function cleanFile(bytes: Buffer, ext: string): Promise<Buffer> {
  const kind = ext.toLowerCase();
  // A file that only carries the name of its kind (a text saved as .docx) holds no Office part to
  // clean: it goes as it is, and so does a PDF too damaged to open.
  try {
    if (OFFICE_KINDS.has(kind)) return cleanOfficeFile(bytes);
    if (kind === 'pdf') return await cleanPdf(bytes);
  } catch (err) {
    if (err instanceof ZipError || (kind === 'pdf' && err instanceof Error)) return bytes;
    throw err;
  }
  return bytes;
}

export function cleanOfficeFile(bytes: Buffer): Buffer {
  const parts = readZip(bytes, () => true);
  const out: Record<string, Buffer | string> = {};
  for (const [name, content] of parts) {
    const lower = name.toLowerCase();
    if (lower === 'docprops/core.xml') out[name] = cleanCore(content.toString('utf8'));
    else if (lower === 'docprops/app.xml') out[name] = cleanApp(content.toString('utf8'));
    else if (lower === 'docprops/custom.xml') out[name] = EMPTY_PROPS;
    else if (/^word\/(document|header\d*|footer\d*|footnotes|endnotes)\.xml$/.test(lower)) {
      out[name] = rejectWordChanges(content.toString('utf8'));
    } else if (/^word\/comments(extended|ids|extensible)?\.xml$/.test(lower)) {
      out[name] = emptyRoot(content.toString('utf8'));
    } else if (lower === 'word/people.xml') out[name] = emptyRoot(content.toString('utf8'));
    else if (/^xl\/comments\d*\.xml$/.test(lower))
      out[name] = emptyExcelComments(content.toString('utf8'));
    else if (
      /^xl\/threadedcomments\/.*\.xml$/.test(lower) ||
      /^xl\/persons\/.*\.xml$/.test(lower)
    ) {
      out[name] = emptyRoot(content.toString('utf8'));
    } else if (/^ppt\/comments\/.*\.xml$/.test(lower) || lower === 'ppt/commentauthors.xml') {
      out[name] = emptyRoot(content.toString('utf8'));
    } else out[name] = content;
  }
  return makeZip(out);
}

/** Every name, note and count in the core properties is emptied; the dates stay as they are. */
function cleanCore(xml: string): string {
  return xml
    .replace(
      /<(dc:creator|cp:lastModifiedBy|dc:description|cp:keywords|dc:subject|cp:category|dc:title|cp:contentStatus|cp:revision|cp:version)\b[^>]*\/>/g,
      '',
    )
    .replace(
      /<(dc:creator|cp:lastModifiedBy|dc:description|cp:keywords|dc:subject|cp:category|dc:title|cp:contentStatus|cp:revision|cp:version)\b[^>]*>[\s\S]*?<\/\1>/g,
      '',
    )
    .replace(/<cp:lastPrinted\b[^>]*>[\s\S]*?<\/cp:lastPrinted>/g, '');
}

function cleanApp(xml: string): string {
  return xml.replace(/<(Company|Manager|HyperlinkBase|Template)\b[^>]*>[\s\S]*?<\/\1>/g, '');
}

/**
 * Accepts every tracked change of a Word part: deleted and moved-away text goes, inserted and moved-to
 * text stays as ordinary text, formatting changes keep their new form, comment marks go.
 */
export function acceptWordChanges(xml: string): string {
  return (
    xml
      // A whole deleted or moved-away run, with its text.
      .replace(/<w:(del|moveFrom)\b[^>]*?(?<!\/)>[\s\S]*?<\/w:\1>/g, '')
      // A mark on a paragraph or row that it was added, deleted or moved: the mark only.
      .replace(/<w:(ins|del|moveFrom|moveTo)\b[^>]*\/>/g, '')
      // Added or moved-to text: kept, unwrapped.
      .replace(/<w:(ins|moveTo)\b[^>]*>/g, '')
      .replace(/<\/w:(ins|moveTo)>/g, '')
      // The record of a formatting change: the new formatting stays, the old one is forgotten.
      .replace(/<w:(\w+)Change\b[^>]*?(?<!\/)>[\s\S]*?<\/w:\1Change>/g, '')
      .replace(/<w:\w+Change\b[^>]*\/>/g, '')
      // The ranges of moves and comments, and the runs that hold a comment's mark.
      .replace(
        /<w:(moveFromRangeStart|moveFromRangeEnd|moveToRangeStart|moveToRangeEnd)\b[^>]*\/>/g,
        '',
      )
      .replace(/<w:(commentRangeStart|commentRangeEnd)\b[^>]*\/>/g, '')
      .replace(
        /<w:r\b[^>]*>(?:(?!<\/w:r>)[\s\S])*?<w:commentReference\b[^>]*\/>(?:(?!<\/w:r>)[\s\S])*?<\/w:r>/g,
        '',
      )
      .replace(/<w:commentReference\b[^>]*\/>/g, '')
  );
}

/**
 * Rejects every tracked change of a Word part: what was suggested and never accepted is left out.
 * Inserted and moved-to text goes; deleted and moved-away text comes back as ordinary text; a
 * formatting change keeps the form the paper shows now (only its record goes); comment marks go.
 */
export function rejectWordChanges(xml: string): string {
  return stripCommentsAndRanges(
    xml
      // A whole inserted or moved-to run, with its text.
      .replace(/<w:(ins|moveTo)\b[^>]*?(?<!\/)>[\s\S]*?<\/w:\1>/g, '')
      // A mark on a paragraph or row that it was added, deleted or moved: the mark only.
      .replace(/<w:(ins|del|moveFrom|moveTo)\b[^>]*\/>/g, '')
      // Deleted or moved-away text: kept, unwrapped, as ordinary text.
      .replace(/<w:(del|moveFrom)\b[^>]*>/g, '')
      .replace(/<\/w:(del|moveFrom)>/g, '')
      .replace(/<w:delText\b/g, '<w:t')
      .replace(/<\/w:delText>/g, '</w:t>')
      .replace(/<w:delInstrText\b/g, '<w:instrText')
      .replace(/<\/w:delInstrText>/g, '</w:instrText>')
      .replace(/<w:(\w+)Change\b[^>]*?(?<!\/)>[\s\S]*?<\/w:\1Change>/g, '')
      .replace(/<w:\w+Change\b[^>]*\/>/g, ''),
  );
}

function stripCommentsAndRanges(xml: string): string {
  return xml
    .replace(
      /<w:(moveFromRangeStart|moveFromRangeEnd|moveToRangeStart|moveToRangeEnd)\b[^>]*\/>/g,
      '',
    )
    .replace(/<w:(commentRangeStart|commentRangeEnd)\b[^>]*\/>/g, '')
    .replace(
      /<w:r\b[^>]*>(?:(?!<\/w:r>)[\s\S])*?<w:commentReference\b[^>]*\/>(?:(?!<\/w:r>)[\s\S])*?<\/w:r>/g,
      '',
    )
    .replace(/<w:commentReference\b[^>]*\/>/g, '');
}

/** How many suggestions in a Word part are still waiting to be accepted. */
export function openWordChanges(xml: string): number {
  return [...xml.matchAll(/<w:(ins|del|moveFrom|moveTo)\b[^>]*?(?<!\/)>/g)].length;
}

/** Accepts every suggestion of a Word file: what a person does with "Accept them". */
export function acceptAllWordChanges(bytes: Buffer): Buffer {
  const parts = readZip(bytes, () => true);
  const out: Record<string, Buffer | string> = {};
  for (const [name, content] of parts) {
    out[name] = /^word\/(document|header\d*|footer\d*|footnotes|endnotes)\.xml$/.test(
      name.toLowerCase(),
    )
      ? acceptWordChanges(content.toString('utf8'))
      : content;
  }
  return makeZip(out);
}

/** The part keeps its root element and its namespaces, with nothing inside. */
function emptyRoot(xml: string): string {
  const head = /^(\s*<\?xml[^>]*\?>\s*)?<([A-Za-z][\w:.-]*)\b([^>]*?)(\/?)>/.exec(xml);
  if (head === null) return xml;
  const [, decl = '', tag, attrs = '', selfClosing] = head;
  if (selfClosing === '/') return xml;
  return `${decl}<${tag}${attrs}></${tag}>`;
}

function emptyExcelComments(xml: string): string {
  const head = /^(\s*<\?xml[^>]*\?>\s*)?<comments\b([^>]*)>/.exec(xml);
  if (head === null) return emptyRoot(xml);
  return `${head[1] ?? ''}<comments${head[2] ?? ''}><authors/><commentList/></comments>`;
}

/** Comment notes, highlights and other review marks on a PDF's pages; links are kept. */
const REVIEW_MARKS = new Set([
  'Text',
  'FreeText',
  'Popup',
  'Highlight',
  'Underline',
  'StrikeOut',
  'Squiggly',
  'Ink',
  'Caret',
  'Stamp',
  'FileAttachment',
  'Sound',
]);

export async function cleanPdf(bytes: Buffer): Promise<Buffer> {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  doc.setTitle('');
  doc.setAuthor('');
  doc.setSubject('');
  doc.setKeywords([]);
  doc.setCreator('');
  doc.setProducer('');
  doc.catalog.delete(PDFName.of('Metadata'));
  for (const page of doc.getPages()) {
    const annots = page.node.Annots();
    if (annots === undefined) continue;
    for (let i = annots.size() - 1; i >= 0; i -= 1) {
      const annot = annots.lookup(i);
      const subtype = (annot as { get?: (key: PDFName) => unknown } | undefined)?.get?.(
        PDFName.of('Subtype'),
      );
      const name = subtype instanceof PDFName ? subtype.asString().replace(/^\//, '') : '';
      if (REVIEW_MARKS.has(name)) annots.remove(i);
    }
  }
  return Buffer.from(await doc.save({ updateFieldAppearances: false }));
}

/**
 * The file turned into a PDF as Word, Excel or PowerPoint would print it, with the program this machine
 * has (LibreOffice). Gives nothing when it is not there or cannot do it: the caller then falls back.
 */
export async function pdfOfFile(bytes: Buffer, ext: string): Promise<Buffer | null> {
  const kind = ext.toLowerCase();
  if (kind === 'pdf') return bytes;
  const soffice = textTools().soffice;
  if (soffice === undefined || !/^(docx?|xlsx?|pptx?|odt|ods|odp|rtf|txt)$/.test(kind)) return null;
  const dir = await mkdtemp(path.join(tmpdir(), 'office-pdf-'));
  try {
    const input = path.join(dir, `paper.${kind}`);
    await writeFile(input, bytes);
    await new Promise<void>((resolve, reject) => {
      execFile(
        soffice,
        [
          `-env:UserInstallation=file://${dir}/profile`,
          '--headless',
          '--convert-to',
          'pdf',
          '--outdir',
          dir,
          input,
        ],
        { cwd: dir, timeout: 120_000, env: { PATH: process.env.PATH ?? '', HOME: dir } },
        (err) => (err === null ? resolve() : reject(new Error(err.message))),
      );
    });
    return await readFile(path.join(dir, 'paper.pdf'));
  } catch {
    return null;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
