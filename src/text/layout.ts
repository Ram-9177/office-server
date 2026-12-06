import { acceptWordChanges } from './clean';
import { wordsOfParagraph } from './word-edit';
import { makeZip, readZip } from './zip';

/**
 * The layout of a Word paper (Batch 17, Sri: "improve with one click; when printed, perfect alignment").
 *
 * The AI, or these rules when it is off, decides what the words are: the title and the paragraphs, each
 * whole, with its sentences tidied. The app then writes them in one office standard, the same every
 * time: the title centred and bold, every paragraph justified with the same spacing and the paper's own
 * font, no hand-made gaps of spaces, tabs or empty lines. The page itself (size, margins, header,
 * footer) is kept as it is. A paper with tables or pictures is not laid out again as a whole: those are
 * kept as they are, and its paragraphs are improved one by one instead.
 */
export interface Laid {
  title: string | null;
  paragraphs: string[];
}

export const DOCUMENT_PART = 'word/document.xml';

export class LayoutRefused extends Error {}

const escapeXml = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Tidies words without the AI: spaces, broken lines, empty paragraphs, the first letter of a sentence. */
export function tidyByRules(paragraphs: readonly string[]): Laid {
  const clean = paragraphs
    .map((p) =>
      p
        .replace(/[\t\u00a0]+/g, ' ')
        .replace(/ {2,}/g, ' ')
        .replace(/\s+([,.;:!?])/g, '$1')
        .replace(/([,.;:!?])(?=[A-Za-z])/g, '$1 ')
        .replace(/(\d)\. (\d)/g, '$1.$2')
        .replace(/(\d), (\d{2,3})\b/g, '$1,$2')
        .trim(),
    )
    .filter((p) => p !== '');
  // The title: a short first line that ends no sentence, when more follows.
  const head = clean[0];
  const isTitle =
    head !== undefined && head.length <= 90 && !/[.!?,;:]$/.test(head) && clean.length > 1;
  const rest = isTitle ? clean.slice(1) : clean;
  // A line broken in the middle of a sentence joins the next one.
  const joined: string[] = [];
  for (const p of rest) {
    const last = joined[joined.length - 1];
    // Joined only when the line plainly runs on: it ends on a small joining word, or it is a long line.
    // A short line (an address, a greeting, a name) stays a line of its own.
    const runsOn =
      last !== undefined &&
      !/[.!?:;)"”’]$/.test(last) &&
      /^[a-z(0-9]/.test(p) &&
      (/\b(and|or|but|the|a|an|of|to|for|with|by|in|on|at|from|that|which|is|are|be|will|shall)$/i.test(
        last,
      ) ||
        last.length >= 45);
    if (last !== undefined && runsOn) {
      joined[joined.length - 1] = `${last} ${p}`;
    } else joined.push(p);
  }
  const capital = (p: string) => p.charAt(0).toUpperCase() + p.slice(1);
  return {
    title: isTitle && head !== undefined ? capital(head) : null,
    paragraphs: joined.map(capital),
  };
}

/** The paragraphs of a Word paper that hold words, as the preview reads them. */
export function wordParagraphsOf(bytes: Buffer): string[] {
  const xml =
    readZip(bytes, (name) => name === DOCUMENT_PART)
      .get(DOCUMENT_PART)
      ?.toString('utf8') ?? '';
  return [...acceptWordChanges(xml).matchAll(/<w:p\b[^>]*?(?<!\/)>[\s\S]*?<\/w:p>/g)]
    .map((m) => wordsOfParagraph(m[0]))
    .filter((p) => p !== '');
}

/** Writes the laid-out words as the body of the paper, keeping its page, header, footer and font. */
export function writeLaidOut(bytes: Buffer, laid: Laid): Buffer {
  const parts = readZip(bytes, () => true);
  const xml = parts.get(DOCUMENT_PART)?.toString('utf8');
  if (xml === undefined) throw new LayoutRefused('This is not a Word paper.');
  const body = /<w:body>([\s\S]*)<\/w:body>/.exec(xml);
  if (body === null) throw new LayoutRefused('This Word paper has no body.');
  if (/<w:tbl\b|<w:drawing\b|<w:pict\b|<w:object\b/.test(body[1] ?? '')) {
    throw new LayoutRefused(
      'This paper has tables or pictures. Improve its paragraphs one by one, so they stay as they are.',
    );
  }
  const sectPr = /<w:sectPr\b[\s\S]*<\/w:sectPr>\s*$/.exec(body[1] ?? '')?.[0] ?? '';
  const font = /<w:rFonts\b[^>]*\/>/.exec(body[1] ?? '')?.[0] ?? '';
  const size = /<w:sz\b[^>]*\/>/.exec(body[1] ?? '')?.[0] ?? '';
  const run = (text: string, extra = '') =>
    `<w:r><w:rPr>${font}${extra}${extra.includes('w:sz') ? '' : size}</w:rPr><w:t xml:space="preserve">${escapeXml(text)}</w:t></w:r>`;
  const paragraphs = [
    ...(laid.title === null
      ? []
      : [
          `<w:p><w:pPr><w:keepNext/><w:jc w:val="center"/><w:spacing w:before="0" w:after="240"/></w:pPr>${run(laid.title, '<w:b/><w:sz w:val="28"/>')}</w:p>`,
        ]),
    ...laid.paragraphs.map(
      (text) =>
        `<w:p><w:pPr><w:widowControl/><w:jc w:val="both"/><w:spacing w:before="0" w:after="160" w:line="276" w:lineRule="auto"/></w:pPr>${run(text)}</w:p>`,
    ),
  ].join('');
  const next = xml.replace(/<w:body>[\s\S]*<\/w:body>/, `<w:body>${paragraphs}${sectPr}</w:body>`);
  const out: Record<string, Buffer | string> = {};
  for (const [name, content] of parts) out[name] = name === DOCUMENT_PART ? next : content;
  return makeZip(out);
}

/**
 * The paper's body placed inside a letterhead (Batch 17): the letterhead's page, margins, header, footer,
 * logo and styles; the paper's words. Both are Word files. A paper with pictures is refused: its pictures
 * live in its own file and would not come across.
 */
export function intoLetterhead(
  paper: Buffer,
  letterhead: Buffer,
  shape: (body: string) => string = (body) => body,
): Buffer {
  const paperXml = readZip(paper, (n) => n === DOCUMENT_PART)
    .get(DOCUMENT_PART)
    ?.toString('utf8');
  const parts = readZip(letterhead, () => true);
  const headXml = parts.get(DOCUMENT_PART)?.toString('utf8');
  if (paperXml === undefined || headXml === undefined)
    throw new LayoutRefused('Both must be Word files.');
  const paperBody = /<w:body>([\s\S]*)<\/w:body>/.exec(acceptWordChanges(paperXml))?.[1] ?? '';
  if (
    /<w:drawing\b|<w:pict\b|<w:object\b|r:id=|r:embed=/.test(
      paperBody.replace(/<w:sectPr\b[\s\S]*<\/w:sectPr>\s*$/, ''),
    )
  ) {
    throw new LayoutRefused(
      'This paper has pictures or links of its own. Download it without a letterhead, or put its pictures in the letterhead file.',
    );
  }
  const content = shape(paperBody.replace(/<w:sectPr\b[\s\S]*<\/w:sectPr>\s*$/, ''));
  const headBody = /<w:body>([\s\S]*)<\/w:body>/.exec(headXml)?.[1] ?? '';
  const headSect = /<w:sectPr\b[\s\S]*<\/w:sectPr>\s*$/.exec(headBody)?.[0] ?? '';
  // What the letterhead holds in its body above the place for the letter (its own address lines, say)
  // stays; a paragraph that says {{letter}} marks where the letter goes, else it goes after them.
  const before = headBody.replace(/<w:sectPr\b[\s\S]*<\/w:sectPr>\s*$/, '');
  const mark = /<w:p\b[^>]*>(?:(?!<\/w:p>)[\s\S])*\{\{letter\}\}(?:(?!<\/w:p>)[\s\S])*<\/w:p>/.exec(
    before,
  );
  const merged =
    mark === null
      ? `${before}${content}`
      : `${before.slice(0, mark.index)}${content}${before.slice(mark.index + mark[0].length)}`;
  const next = headXml.replace(
    /<w:body>[\s\S]*<\/w:body>/,
    `<w:body>${merged}${headSect}</w:body>`,
  );
  const out: Record<string, Buffer | string> = {};
  for (const [name, part] of parts) out[name] = name === DOCUMENT_PART ? next : part;
  return makeZip(out);
}
