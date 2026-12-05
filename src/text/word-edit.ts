import { acceptWordChanges } from './clean';
import { makeZip, readZip } from './zip';

/**
 * Changes one paragraph of a Word file from the app's preview (Batch 17), as a tracked change in the
 * name of the person and the role they work as: so Word shows it too, and the clean copy accepts it.
 * The paragraph is found by its place among the paragraphs that hold words, and must still say what
 * the person saw: if someone changed it meanwhile, nothing is written.
 */
export type ParagraphOp = 'replace' | 'add' | 'remove';

export class ParagraphMoved extends Error {
  constructor() {
    super('This paragraph has changed since you opened the paper.');
    this.name = 'ParagraphMoved';
  }
}

/** The part of a Word file that holds its body. */
const DOCUMENT_PART = 'word/document.xml';
const PARAGRAPH = /<w:p\b[^>]*?(?<!\/)>[\s\S]*?<\/w:p>/g;

const escapeXml = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const decode = (text: string) =>
  text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');

/** The words of one paragraph's XML, with its tracked changes accepted. */
export function wordsOfParagraph(xml: string): string {
  const accepted = acceptWordChanges(xml);
  return [...accepted.matchAll(/<w:t\b[^>]*>([\s\S]*?)<\/w:t>|<w:tab\/>/g)]
    .map((m) => (m[0].startsWith('<w:tab') ? '\t' : decode(m[1] ?? '')))
    .join('')
    .trim();
}

export function editWordParagraph(
  bytes: Buffer,
  edit: {
    op: ParagraphOp;
    index: number;
    expected: string;
    text?: string;
    author: string;
    at: Date;
  },
): Buffer {
  const parts = readZip(bytes, () => true);
  const doc = parts.get(DOCUMENT_PART);
  if (doc === undefined) throw new ParagraphMoved();
  const xml = doc.toString('utf8');

  let seen = -1;
  let found: { start: number; end: number; xml: string } | undefined;
  for (const m of xml.matchAll(PARAGRAPH)) {
    if (wordsOfParagraph(m[0]) === '') continue;
    seen += 1;
    if (seen === edit.index) {
      found = { start: m.index, end: m.index + m[0].length, xml: m[0] };
      break;
    }
  }
  if (found === undefined || wordsOfParagraph(found.xml) !== edit.expected.trim())
    throw new ParagraphMoved();

  const mark = `w:id="${900000 + Math.floor(Math.random() * 99999)}" w:author="${escapeXml(edit.author)}" w:date="${edit.at.toISOString().replace(/\.\d{3}Z$/, 'Z')}"`;
  const props = /<w:pPr\b[\s\S]*?<\/w:pPr>/.exec(found.xml)?.[0] ?? '';
  const runProps = /<w:rPr\b[\s\S]*?<\/w:rPr>/.exec(found.xml.replace(props, ''))?.[0] ?? '';
  const open = /^<w:p\b[^>]*>/.exec(found.xml)?.[0] ?? '<w:p>';
  const inserted = (text: string) =>
    `<w:ins ${mark}><w:r>${runProps}<w:t xml:space="preserve">${escapeXml(text)}</w:t></w:r></w:ins>`;
  const deletedBody = () => {
    const accepted = acceptWordChanges(found.xml);
    const inner = accepted
      .replace(/^<w:p\b[^>]*>/, '')
      .replace(/<\/w:p>$/, '')
      .replace(props, '');
    const runs = inner
      .replace(/<w:t\b([^>]*)>/g, '<w:delText$1>')
      .replace(/<\/w:t>/g, '</w:delText>');
    return `<w:del ${mark}>${runs}</w:del>`;
  };

  let replacement: string;
  if (edit.op === 'replace')
    replacement = `${open}${props}${deletedBody()}${inserted(edit.text ?? '')}</w:p>`;
  else if (edit.op === 'remove') replacement = `${open}${props}${deletedBody()}</w:p>`;
  else replacement = `${found.xml}<w:p>${props}${inserted(edit.text ?? '')}</w:p>`;

  const out: Record<string, Buffer | string> = {};
  for (const [name, content] of parts) {
    out[name] =
      name === 'word/document.xml'
        ? xml.slice(0, found.start) + replacement + xml.slice(found.end)
        : content;
  }
  return makeZip(out);
}
