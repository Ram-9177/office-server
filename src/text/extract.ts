import { makeZip, readZip, ZipError } from './zip';

/**
 * Reads the words out of a file, for search (the plan, "Search inside files").
 *
 * Word, Excel and PowerPoint files (.docx, .xlsx, .pptx) are zips of XML: the words are taken from
 * the XML. Text files are read as they are. Every other kind (a PDF, a scan, an old .doc) has no reader
 * yet: its title and tags are still searched, and the file says so on its card.
 *
 * Text that was deleted with Track Changes on is not read: it is not what the paper says.
 */
export type TextState = 'read' | 'ocr' | 'empty' | 'no_reader' | 'too_big' | 'failed';
export interface TextRead {
  state: TextState;
  text: string;
}

/** The most text kept for one paper. A longer one is cut here: its first part is what is searched. */
export const MOST_TEXT = 1_000_000;
/** A file larger than this is not opened for its text. */
export const MOST_BYTES = 25_000_000;

const PLAIN = new Set(['txt', 'md', 'csv', 'tsv', 'log', 'json', 'xml', 'html', 'htm', 'rtf']);
export const READERS: readonly string[] = ['docx', 'xlsx', 'pptx', ...PLAIN];

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decode = (xml: string): string =>
  xml.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-z]+);/g, (whole, code: string) => {
    if (code.startsWith('#x')) return String.fromCodePoint(parseInt(code.slice(2), 16) || 32);
    if (code.startsWith('#')) return String.fromCodePoint(parseInt(code.slice(1), 10) || 32);
    return ENTITIES[code] ?? whole;
  });

/** The text of the elements named, each run joined, with a new line where `breakAt` ends. */
function wordsOf(xml: string, element: string, breakAt: string): string {
  const text = new RegExp(
    `<${element}(?:\\s[^>]*)?>([^<]*)</${element}>|</${breakAt}>|<w:tab/>|<w:br/>`,
    'g',
  );
  let out = '';
  for (const found of xml.matchAll(text)) {
    if (found[1] !== undefined) out += decode(found[1]);
    else if (found[0] === `</${breakAt}>`) out += '\n';
    else out += ' ';
  }
  return out;
}

/** Characters a database text cannot hold, and those nobody reads: each becomes a space. */
const readable = (text: string): string => {
  let out = '';
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 32;
    out += code < 32 && code !== 9 && code !== 10 && code !== 13 ? ' ' : ch;
  }
  return out;
};
const tidyText = (text: string): string =>
  readable(text)
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, MOST_TEXT);

const byNumber = (a: string, b: string) =>
  Number(/(\d+)\.xml$/.exec(a)?.[1] ?? 0) - Number(/(\d+)\.xml$/.exec(b)?.[1] ?? 0);

const WORD_BODY = 'word/document.xml';
const EXCEL_BOOK = 'xl/workbook.xml';
const EXCEL_STRINGS = 'xl/sharedStrings.xml';

function fromWord(bytes: Buffer): string {
  const parts = readZip(bytes, (name) =>
    /^word\/(document|footnotes|endnotes|header\d*|footer\d*)\.xml$/.test(name),
  );
  const body = parts.get(WORD_BODY);
  if (body === undefined) throw new ZipError('This is not a Word file.');
  const rest = [...parts.keys()].filter((name) => name !== WORD_BODY).sort();
  return [body, ...rest.map((name) => parts.get(name) ?? Buffer.alloc(0))]
    .map((xml) => wordsOf(xml.toString('utf8'), 'w:t', 'w:p'))
    .join('\n');
}

function fromExcel(bytes: Buffer): string {
  const parts = readZip(
    bytes,
    (name) =>
      name === EXCEL_STRINGS || name === EXCEL_BOOK || /^xl\/worksheets\/[^/]+\.xml$/.test(name),
  );
  const book = parts.get(EXCEL_BOOK);
  if (book === undefined) throw new ZipError('This is not an Excel file.');
  const sheets = [...book.toString('utf8').matchAll(/<sheet\s[^>]*\bname="([^"]*)"/g)]
    .map((found) => decode(found[1] ?? ''))
    .join('\n');
  // Words are kept once, in a shared list (each one cell's words: one line each)...
  const strings = parts.get(EXCEL_STRINGS);
  const shared = strings === undefined ? '' : wordsOf(strings.toString('utf8'), 't', 'si');
  // ...or, by some programs, inside the cell itself. Numbers are not read: only words are searched.
  const inline = [...parts.keys()]
    .filter((name) => name.startsWith('xl/worksheets/'))
    .sort(byNumber)
    .map((name) => wordsOf((parts.get(name) ?? Buffer.alloc(0)).toString('utf8'), 't', 'is'))
    .join('\n');
  return `${sheets}\n${shared}\n${inline}`;
}

function fromPowerPoint(bytes: Buffer): string {
  const parts = readZip(bytes, (name) => /^ppt\/(slides|notesSlides)\/[^/]+\.xml$/.test(name));
  if (parts.size === 0) throw new ZipError('This is not a PowerPoint file.');
  return [...parts.keys()]
    .sort(byNumber)
    .map((name) => wordsOf((parts.get(name) ?? Buffer.alloc(0)).toString('utf8'), 'a:t', 'a:p'))
    .join('\n');
}

function fromPlain(bytes: Buffer): string {
  // A file that is not text has bytes no text has. It is not guessed at.
  if (bytes.subarray(0, 8000).includes(0)) throw new ZipError('This is not a text file.');
  const text = bytes.toString('utf8');
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

/** The words of a file, by its extension. It never throws: a file it cannot read says so. */
export function extractText(bytes: Buffer, ext: string): TextRead {
  const kind = ext.toLowerCase();
  if (!READERS.includes(kind)) return { state: 'no_reader', text: '' };
  if (bytes.length > MOST_BYTES) return { state: 'too_big', text: '' };
  try {
    const raw =
      kind === 'docx'
        ? fromWord(bytes)
        : kind === 'xlsx'
          ? fromExcel(bytes)
          : kind === 'pptx'
            ? fromPowerPoint(bytes)
            : fromPlain(bytes);
    const text = tidyText(raw);
    return text === '' ? { state: 'empty', text: '' } : { state: 'read', text };
  } catch {
    return { state: 'failed', text: '' };
  }
}

const escape = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** A small real Word file holding these paragraphs: for the test bench and the tests. */
export function makeDocx(paragraphs: readonly string[]): Buffer {
  const body = paragraphs
    .map((each) => `<w:p><w:r><w:t xml:space="preserve">${escape(each)}</w:t></w:r></w:p>`)
    .join('');
  return makeZip({
    '[Content_Types].xml':
      '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
    '_rels/.rels':
      '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
    'word/document.xml': `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}</w:body></w:document>`,
  });
}
