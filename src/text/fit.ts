import { acceptWordChanges } from './clean';
import { DOCUMENT_PART, LayoutRefused } from './layout';
import { wordsOfParagraph } from './word-edit';
import { makeZip, readZip } from './zip';

/**
 * Fitting a paper to the page it prints on (Batch 19, Sri, 6 December: "the doc should fit to the
 * letterhead, and the AI optimises the alignment").
 *
 * Two things, and only these: the paper's tables, deep indents and a page break at the very start are
 * made to sit inside the letterhead's own margins; and each paragraph is aligned (left, centre, right or
 * justified), as the AI or the rules below decide. The words, their order, their fonts and every other
 * mark of the paper are never touched: a fitted paper says exactly what the paper says.
 */
export const ALIGNS = ['left', 'center', 'right', 'justify'] as const;
export type Align = (typeof ALIGNS)[number];

/** Word's own name for each alignment. */
const JC: Record<Align, string> = {
  left: 'left',
  center: 'center',
  right: 'right',
  justify: 'both',
};

/** The most a paragraph is indented once fitted, in twentieths of a point: one inch. */
const MOST_INDENT = 1440;

interface Span {
  start: number;
  end: number;
}

/**
 * The paragraphs that stand on their own in a body (not those inside a table), in order, with where each
 * begins and ends. A table is read past whole, however deep its own tables go.
 */
export function topLevelParagraphs(body: string): Span[] {
  const found: Span[] = [];
  const tag = /<w:tbl\b[^>]*>|<\/w:tbl>|<w:p\b[^>]*\/>|<w:p\b[^>]*>|<\/w:p>/g;
  let depth = 0;
  let open: number | null = null;
  for (let m = tag.exec(body); m !== null; m = tag.exec(body)) {
    const t = m[0];
    if (t.startsWith('<w:tbl')) depth += 1;
    else if (t === '</w:tbl>') depth = Math.max(0, depth - 1);
    else if (depth > 0) continue;
    else if (t.endsWith('/>')) found.push({ start: m.index, end: m.index + t.length });
    else if (t === '</w:p>') {
      if (open !== null) found.push({ start: open, end: m.index + t.length });
      open = null;
    } else open = m.index;
  }
  return found;
}

const bodyOf = (xml: string) => {
  const inner = /<w:body>([\s\S]*)<\/w:body>/.exec(xml)?.[1] ?? '';
  return inner.replace(/<w:sectPr\b[\s\S]*<\/w:sectPr>\s*$/, '');
};

function documentXml(bytes: Buffer): string {
  const xml = readZip(bytes, (n) => n === DOCUMENT_PART)
    .get(DOCUMENT_PART)
    ?.toString('utf8');
  if (xml === undefined) throw new LayoutRefused('This is not a Word paper.');
  return acceptWordChanges(xml);
}

/** The words of each paragraph that stands on its own, empty ones too: the list an alignment follows. */
export function fitParagraphsOf(bytes: Buffer): string[] {
  const body = bodyOf(documentXml(bytes));
  return topLevelParagraphs(body).map((span) => wordsOfParagraph(body.slice(span.start, span.end)));
}

/** Elements that come after the alignment in a paragraph's properties, in Word's own order. */
const AFTER_JC =
  /<w:(textDirection|textAlignment|textboxTightWrap|outlineLvl|divId|cnfStyle|rPr|sectPr|pPrChange)\b/;

/** One paragraph with its alignment set, in the place Word expects it. */
export function alignParagraph(paragraph: string, align: Align): string {
  const jc = `<w:jc w:val="${JC[align]}"/>`;
  if (/^<w:p\b[^>]*\/>$/.test(paragraph)) {
    return paragraph.replace(/\/>$/, `><w:pPr>${jc}</w:pPr></w:p>`);
  }
  const props = /<w:pPr>([\s\S]*?)<\/w:pPr>|<w:pPr\/>/.exec(paragraph);
  if (props === null) {
    return paragraph.replace(/^(<w:p\b[^>]*>)/, `$1<w:pPr>${jc}</w:pPr>`);
  }
  let inside = (props[1] ?? '').replace(/<w:jc\b[^>]*\/>/g, '');
  const after = AFTER_JC.exec(inside);
  inside =
    after === null
      ? `${inside}${jc}`
      : `${inside.slice(0, after.index)}${jc}${inside.slice(after.index)}`;
  return `${paragraph.slice(0, props.index)}<w:pPr>${inside}</w:pPr>${paragraph.slice(props.index + props[0].length)}`;
}

/**
 * The body made to fit, and aligned: `aligns[i]` is for the i-th paragraph that stands on its own (as
 * `fitParagraphsOf` lists them); a missing or null entry leaves that paragraph as it was.
 */
export function fitBody(content: string, aligns: readonly (Align | null)[] | null): string {
  let body = content;
  if (aligns !== null) {
    const spans = topLevelParagraphs(body);
    // From the end, so the places found stay true while each is changed.
    for (let i = spans.length - 1; i >= 0; i -= 1) {
      const align = aligns[i];
      const span = spans[i];
      if (align === null || align === undefined || span === undefined) continue;
      body =
        body.slice(0, span.start) +
        alignParagraph(body.slice(span.start, span.end), align) +
        body.slice(span.end);
    }
  }
  return (
    body
      // A table is as wide as the letterhead's page allows, and starts at its margin.
      .replace(/<w:tblW\b[^>]*\/>/g, '<w:tblW w:w="5000" w:type="pct"/>')
      .replace(/<w:tblInd\b[^>]*\/>/g, '')
      .replace(/<w:tblLayout\b[^>]*\/>/g, '')
      // No indent deeper than an inch: the letterhead's margins are the paper's margins now.
      .replace(/<w:ind\b[^>]*\/>/g, (ind) =>
        ind.replace(
          /w:(left|right|start|end|firstLine|hanging)="(-?\d+)"/g,
          (whole, side, value) =>
            Number(value) > MOST_INDENT ? `w:${String(side)}="${MOST_INDENT}"` : whole,
        ),
      )
      // The letter begins on the letterhead's first page, not after it.
      .replace(/^(\s*<w:p\b[^>]*>(?:(?!<\/w:p>)[\s\S])*?)<w:pageBreakBefore\/>/, '$1')
  );
}

/** A plain paper (no letterhead) fitted and aligned the same way. */
export function fitWord(bytes: Buffer, aligns: readonly (Align | null)[] | null): Buffer {
  const parts = readZip(bytes, () => true);
  const xml = parts.get(DOCUMENT_PART)?.toString('utf8');
  if (xml === undefined) throw new LayoutRefused('This is not a Word paper.');
  const accepted = acceptWordChanges(xml);
  const inner = /<w:body>([\s\S]*)<\/w:body>/.exec(accepted)?.[1] ?? '';
  const sect = /<w:sectPr\b[\s\S]*<\/w:sectPr>\s*$/.exec(inner)?.[0] ?? '';
  const next = accepted.replace(
    /<w:body>[\s\S]*<\/w:body>/,
    `<w:body>${fitBody(inner.slice(0, inner.length - sect.length), aligns)}${sect}</w:body>`,
  );
  const out: Record<string, Buffer | string> = {};
  for (const [name, part] of parts) out[name] = name === DOCUMENT_PART ? next : part;
  return makeZip(out);
}

const DATE_LINE =
  /^(date[d]?\s*[:.-]?\s*)?(\d{1,2}[./-]\d{1,2}[./-]\d{2,4}|\d{1,2}(st|nd|rd|th)?\s+[A-Za-z]{3,9},?\s+\d{4}|[A-Za-z]{3,9}\s+\d{1,2},?\s+\d{4})\.?$/i;

/**
 * The alignment of each paragraph by plain rules, used when the AI is off or does not answer well: the
 * date on the right; a short heading in the middle; long running text justified; everything else (the
 * address, "Sub:", "Dear Sir", "Yours faithfully", the name under the signature) on the left.
 */
export function alignByRules(paragraphs: readonly string[]): (Align | null)[] {
  const firstWords = paragraphs.findIndex((p) => p.trim() !== '');
  return paragraphs.map((raw, i) => {
    const p = raw.trim();
    if (p === '') return null;
    if (p.length <= 40 && DATE_LINE.test(p)) return 'right';
    if (/^(sub(ject)?|re|ref(erence)?(\.|\s)?\s*(no)?)\s*[:.-]/i.test(p)) return 'left';
    if (/^(dear|respected|to,?$|yours|thanking|with regards|regards|sincerely)/i.test(p))
      return 'left';
    const heading =
      p.length <= 80 &&
      !/[.,;:]$/.test(p) &&
      (p === p.toUpperCase() && /[A-Z]/.test(p) ? true : i === firstWords && p.length <= 60);
    if (heading && !/^to\b/i.test(p)) return 'center';
    if (p.length >= 120) return 'justify';
    return 'left';
  });
}

/** The AI's alignment, checked: the same number of paragraphs, each one of the four. Else null. */
export function readAlignPlan(answer: string, count: number): (Align | null)[] | null {
  const json = /\{[\s\S]*\}|\[[\s\S]*\]/.exec(answer)?.[0];
  if (json === undefined) return null;
  try {
    const read = JSON.parse(json) as unknown;
    const list = Array.isArray(read) ? read : (read as { align?: unknown }).align;
    if (!Array.isArray(list) || list.length !== count) return null;
    const out: (Align | null)[] = [];
    for (const each of list) {
      if (each === null) out.push(null);
      else if (typeof each === 'string' && (ALIGNS as readonly string[]).includes(each))
        out.push(each as Align);
      else return null;
    }
    return out;
  } catch {
    return null;
  }
}

/** What the AI is told, with the paragraphs numbered. */
export const ALIGN_SYSTEM = [
  'You set the alignment of each paragraph of an Indian office letter or paper, for printing on the',
  "office's letterhead. You never change, add or remove words. Reply with JSON only:",
  '{"align": [...]} with exactly one entry per paragraph, in order, each one of',
  '"left", "center", "right", "justify", or null for an empty paragraph.',
  'Usual Indian office practice: reference number and the date line on one side (date on the right);',
  '"To," and the address on the left; a heading or title centred; "Sub:" and "Ref:" on the left;',
  'salutation on the left; the body paragraphs justified; "Yours faithfully", the signature, the',
  'name and designation on the left (or right if the paper already signs on the right); a short list',
  'item on the left; "Copy to:" on the left.',
].join('\n');

export const alignPrompt = (paragraphs: readonly string[]) =>
  paragraphs.map((p, i) => `${i + 1}. ${p.trim() === '' ? '(empty)' : p.slice(0, 600)}`).join('\n');
