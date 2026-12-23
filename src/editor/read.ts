import { acceptWordChanges } from '../text/clean';
import { readZip } from '../text/zip';
import {
  FONTS,
  FONT_SIZES,
  LINE_HEIGHTS,
  MOST_INDENT,
  type LineHeight,
  type Alignment,
  type EditorDoc,
  type EditorNode,
  type Inline,
  type Mark,
} from './shape';
import { MARGINS, PAGE_SIZES, PLAIN_PAGE, type PageLayout } from './page';
import { addressOf, PICTURE_LIMITS, pictureOf } from './picture';
import { SIGNATURE, WORD_HIGHLIGHTS } from './write';
import { childNamed, childrenNamed, findFirst, isElement, parseXml, type XmlElement } from './xml';

// The two parts of a Word file the editor reads.
const DOCUMENT = 'word/document.xml';
const NUMBERING = 'word/numbering.xml';
const RELATIONS = 'word/_rels/document.xml.rels';

/**
 * Opens a Word file in the app's editor (Batch 32): headings, paragraphs, bold, italic, underline,
 * font size, alignment, lists and tables come across. Open tracked changes are accepted first, as the
 * clean copy does. What the editor cannot show yet is named in `warnings`, so the person is told before
 * they save over it; nothing is dropped without a word.
 */

export interface Opened {
  doc: EditorDoc;
  /** The page: size, way up, margins, top and bottom lines, page numbers (Batch 33). */
  page: PageLayout;
  /** Plain sentences, one per kind of part the editor does not show yet. */
  warnings: string[];
}

export class NotAWordFile extends Error {}

const WARN = {
  picture:
    'Some pictures in this paper are not PNG or JPEG, or are over 5 MB, so the editor cannot show them. Saving here leaves them out.',
  textBox: 'Text boxes and shapes are not shown in the editor yet. Saving here leaves them out.',
  other:
    'Some parts of this paper (such as fields or embedded objects) are not shown in the editor.',
} as const;

const ALIGN: Record<string, Alignment> = {
  left: 'left',
  start: 'left',
  center: 'center',
  right: 'right',
  end: 'right',
  both: 'justify',
  distribute: 'justify',
};

interface ListLevel {
  numId: string;
  level: number;
  ordered: boolean;
}

/** numId → for each level, whether it is numbered (true) or a bullet (false). */
function numberingOf(parts: Map<string, Buffer>): Map<string, boolean[]> {
  const out = new Map<string, boolean[]>();
  const file = parts.get(NUMBERING);
  if (file === undefined) return out;
  const root = parseXml(file.toString('utf8'));
  const numbering = findFirst(root, 'w:numbering');
  if (numbering === undefined) return out;
  const abstract = new Map<string, boolean[]>();
  for (const a of childrenNamed(numbering, 'w:abstractNum')) {
    const levels: boolean[] = [];
    for (const lvl of childrenNamed(a, 'w:lvl')) {
      const fmt = childNamed(lvl, 'w:numFmt')?.attrs['w:val'] ?? 'decimal';
      levels[Number(lvl.attrs['w:ilvl'] ?? 0)] = fmt !== 'bullet' && fmt !== 'none';
    }
    abstract.set(a.attrs['w:abstractNumId'] ?? '', levels);
  }
  for (const num of childrenNamed(numbering, 'w:num')) {
    const id = childNamed(num, 'w:abstractNumId')?.attrs['w:val'] ?? '';
    out.set(num.attrs['w:numId'] ?? '', abstract.get(id) ?? []);
  }
  return out;
}

const on = (el: XmlElement | undefined) =>
  el !== undefined && !['0', 'false', 'none'].includes(el.attrs['w:val'] ?? 'true');

function marksOf(rPr: XmlElement | undefined): Mark[] {
  if (rPr === undefined) return [];
  const marks: Mark[] = [];
  if (on(childNamed(rPr, 'w:b'))) marks.push({ type: 'bold' });
  if (on(childNamed(rPr, 'w:i'))) marks.push({ type: 'italic' });
  if (on(childNamed(rPr, 'w:u'))) marks.push({ type: 'underline' });
  // Batch 36: strikethrough, superscript and subscript.
  if (on(childNamed(rPr, 'w:strike'))) marks.push({ type: 'strike' });
  const vertical = childNamed(rPr, 'w:vertAlign')?.attrs['w:val'];
  if (vertical === 'subscript') marks.push({ type: 'subscript' });
  if (vertical === 'superscript') marks.push({ type: 'superscript' });
  const style: {
    fontSize?: string;
    fontFamily?: (typeof FONTS)[number];
    color?: string;
    backgroundColor?: string;
  } = {};
  const half = Number(childNamed(rPr, 'w:sz')?.attrs['w:val']);
  if (Number.isFinite(half) && (FONT_SIZES as readonly number[]).includes(half / 2)) {
    style.fontSize = `${half / 2}pt`;
  }
  // A font the editor offers is kept; any other is left to the paper's own font.
  const fonts = childNamed(rPr, 'w:rFonts');
  const font = [fonts?.attrs['w:ascii'], fonts?.attrs['w:hAnsi'], fonts?.attrs['w:cs']].find(
    (name): name is (typeof FONTS)[number] =>
      (FONTS as readonly (string | undefined)[]).includes(name),
  );
  if (font !== undefined) style.fontFamily = font;
  const colour = hexOf(childNamed(rPr, 'w:color')?.attrs['w:val']);
  if (colour !== null) style.color = colour;
  // Word's highlighter by its name, else shading behind the words.
  const named = childNamed(rPr, 'w:highlight')?.attrs['w:val'] ?? '';
  const highlight =
    (WORD_HIGHLIGHTS as Record<string, string | undefined>)[named] ??
    hexOf(childNamed(rPr, 'w:shd')?.attrs['w:fill']);
  if (highlight !== null) style.backgroundColor = highlight;
  if (Object.keys(style).length > 0) marks.push({ type: 'textStyle', attrs: style });
  return marks;
}

/** A Word colour (RRGGBB) as the editor's #rrggbb; "auto" and anything else as none. */
function hexOf(value: string | undefined): string | null {
  return value !== undefined && /^[0-9a-fA-F]{6}$/.test(value) ? `#${value.toLowerCase()}` : null;
}

/** Word's line spacing (in 240ths of a line) to the nearest offered; an exact height is not a multiple. */
function lineHeightOf(pPr: XmlElement | undefined): LineHeight | undefined {
  const spacing = pPr === undefined ? undefined : childNamed(pPr, 'w:spacing');
  const rule = spacing?.attrs['w:lineRule'] ?? 'auto';
  const line = Number(spacing?.attrs['w:line']);
  if (rule !== 'auto' || !Number.isFinite(line) || line <= 0) return undefined;
  const lines = line / 240;
  let best: LineHeight | undefined;
  for (const each of LINE_HEIGHTS) {
    const off = Math.abs(Number(each) - lines);
    if (off <= 0.1 && (best === undefined || off < Math.abs(Number(best) - lines))) best = each;
  }
  return best;
}

/** Word's left indent in steps of half an inch (720 twentieths of a point). */
function indentOf(pPr: XmlElement | undefined): number | undefined {
  const ind = pPr === undefined ? undefined : childNamed(pPr, 'w:ind');
  const left = Number(ind?.attrs['w:left'] ?? ind?.attrs['w:start']);
  if (!Number.isFinite(left) || left <= 0) return undefined;
  const steps = Math.min(MOST_INDENT, Math.round(left / 720));
  return steps === 0 ? undefined : steps;
}

const sameMarks = (a: Mark[] | undefined, b: Mark[] | undefined) =>
  JSON.stringify(a ?? []) === JSON.stringify(b ?? []);

/** The pictures of the file being read: a relationship id to its bytes (set by docxToEditor). */
let mediaOf: (id: string) => Buffer | undefined = () => undefined;

/** A drawing in a Word run as the editor's picture, or null when it cannot be shown. */
function pictureNode(drawing: XmlElement): EditorNode | null {
  const blip = findFirst(drawing, 'a:blip');
  const bytes = mediaOf(blip?.attrs['r:embed'] ?? '');
  if (bytes === undefined || bytes.length > PICTURE_LIMITS.bytes) return null;
  const picture = pictureOf(bytes);
  if (picture === null) return null;
  const extent = findFirst(drawing, 'wp:extent');
  // Word measures in EMU: 9525 to a screen pixel.
  const shown = Math.round(Number(extent?.attrs.cx ?? picture.width * 9525) / 9525);
  const width = Math.min(
    PICTURE_LIMITS.maxWidth,
    Math.max(PICTURE_LIMITS.minWidth, Number.isFinite(shown) ? shown : picture.width),
  );
  const named = findFirst(drawing, 'wp:docPr');
  const signature = named?.attrs.descr === SIGNATURE || named?.attrs.name === SIGNATURE;
  const alt = (named?.attrs.title ?? (signature ? '' : (named?.attrs.descr ?? '')))
    .split('')
    .map((letter) => (letter.charCodeAt(0) < 32 ? ' ' : letter))
    .join('')
    .slice(0, 150);
  return {
    type: 'image',
    attrs: {
      src: addressOf(picture),
      width,
      ...(alt === '' ? {} : { alt }),
      ...(signature ? { signature: true } : {}),
    },
  };
}

function inlineOf(
  p: XmlElement,
  warn: Set<string>,
  breaks: { page: boolean; pictures: EditorNode[] },
): Inline[] {
  const out: Inline[] = [];
  const push = (text: string, marks: Mark[]) => {
    if (text === '') return;
    const last = out[out.length - 1];
    if (last?.type === 'text' && sameMarks(last.marks, marks)) {
      last.text += text;
      return;
    }
    out.push(marks.length === 0 ? { type: 'text', text } : { type: 'text', text, marks });
  };
  const walk = (el: XmlElement) => {
    for (const child of el.children) {
      if (!isElement(child)) continue;
      switch (child.name) {
        case 'w:r': {
          const marks = marksOf(childNamed(child, 'w:rPr'));
          for (const part of child.children) {
            if (!isElement(part)) continue;
            if (part.name === 'w:t')
              push(part.children.filter((c): c is string => typeof c === 'string').join(''), marks);
            else if (part.name === 'w:tab') push('\t', marks);
            else if (part.name === 'w:br' || part.name === 'w:cr') {
              if (part.attrs['w:type'] === 'page') breaks.page = true;
              else out.push({ type: 'hardBreak' });
            } else if (part.name === 'w:drawing') {
              const picture = pictureNode(part);
              if (picture === null) warn.add(WARN.picture);
              else breaks.pictures.push(picture);
            } else if (part.name === 'w:pict') warn.add(WARN.picture);
            else if (part.name === 'mc:AlternateContent') warn.add(WARN.textBox);
            else if (part.name === 'w:object') warn.add(WARN.other);
          }
          break;
        }
        // Links, fields, content controls and smart tags: their words are kept, the wrapper is not.
        case 'w:hyperlink':
        case 'w:fldSimple':
        case 'w:smartTag':
        case 'w:ins':
          walk(child);
          break;
        case 'w:sdt':
          walk(childNamed(child, 'w:sdtContent') ?? child);
          break;
        default:
          break;
      }
    }
  };
  walk(p);
  return out;
}

interface Para {
  node: EditorNode;
  list: ListLevel | null;
  /** A new page starts before or after this paragraph. */
  breakBefore: boolean;
  breakAfter: boolean;
  /** Pictures in the paragraph, placed after its words, aligned as it was. */
  pictures: EditorNode[];
}

function paragraphOf(p: XmlElement, numbering: Map<string, boolean[]>, warn: Set<string>): Para {
  const pPr = childNamed(p, 'w:pPr');
  const style = childNamed(pPr ?? p, 'w:pStyle')?.attrs['w:val'] ?? '';
  const align = ALIGN[childNamed(pPr ?? p, 'w:jc')?.attrs['w:val'] ?? ''];
  const breaks = { page: false, pictures: [] as EditorNode[] };
  const content = inlineOf(p, warn, breaks);
  const before = on(childNamed(pPr ?? p, 'w:pageBreakBefore'));
  const marks = { breakBefore: before, breakAfter: breaks.page, pictures: breaks.pictures };
  const textAlign = align === undefined || align === 'left' ? undefined : align;
  const numPr = pPr === undefined ? undefined : childNamed(pPr, 'w:numPr');
  const numId = numPr === undefined ? undefined : childNamed(numPr, 'w:numId')?.attrs['w:val'];
  const inList = numPr !== undefined && numId !== undefined && numId !== '0';
  // Batch 36: line spacing and indent. A list keeps its own indent, by its level.
  const lineHeight = lineHeightOf(pPr);
  const indent = inList ? undefined : indentOf(pPr);
  const settings = {
    ...(textAlign === undefined ? {} : { textAlign }),
    ...(lineHeight === undefined ? {} : { lineHeight }),
    ...(indent === undefined ? {} : { indent }),
  };
  const heading = /^(?:Heading([1-9])|Title)$/i.exec(style);
  let node: EditorNode;
  if (heading !== null) {
    const level = Math.min(Number(heading[1] ?? 1), 3) as 1 | 2 | 3;
    node = {
      type: 'heading',
      attrs: { level, ...settings },
      ...(content.length === 0 ? {} : { content }),
    };
  } else {
    node = {
      type: 'paragraph',
      ...(Object.keys(settings).length === 0 ? {} : { attrs: settings }),
      ...(content.length === 0 ? {} : { content }),
    };
  }
  if (numPr === undefined || numId === undefined || numId === '0')
    return { node, list: null, ...marks };
  const level = Math.min(Number(childNamed(numPr, 'w:ilvl')?.attrs['w:val'] ?? 0), 8);
  const ordered = numbering.get(numId)?.[level] ?? false;
  return { node, list: { numId, level, ordered }, ...marks };
}

/** Consecutive list paragraphs become one list, nested by their level. */
function withLists(paras: Para[]): EditorNode[] {
  const out: EditorNode[] = [];
  let i = 0;
  const build = (level: number): EditorNode => {
    const first = paras[i]!.list!;
    const items: EditorNode[] = [];
    while (i < paras.length) {
      const here = paras[i]!;
      if (here.list === null || here.list.level < level) break;
      if (here.list.level > level) {
        const nested = build(here.list.level);
        const last = items[items.length - 1];
        if (last !== undefined && last.type === 'listItem') last.content.push(nested);
        else items.push({ type: 'listItem', content: [{ type: 'paragraph' }, nested] });
        continue;
      }
      if (here.list.ordered !== first.ordered && items.length > 0) break;
      items.push({ type: 'listItem', content: [here.node, ...here.pictures] });
      i += 1;
    }
    return { type: first.ordered ? 'orderedList' : 'bulletList', content: items };
  };
  while (i < paras.length) {
    const here = paras[i]!;
    if (here.list === null) {
      if (here.breakBefore) out.push({ type: 'pageBreak' });
      // A paragraph that only holds a page break is the page break.
      const empty = here.node.type === 'paragraph' && here.node.content === undefined;
      if (!(empty && (here.breakAfter || here.pictures.length > 0))) out.push(here.node);
      const align =
        here.node.type === 'paragraph' || here.node.type === 'heading'
          ? here.node.attrs?.textAlign
          : undefined;
      for (const picture of here.pictures) {
        if (picture.type === 'image' && (align === 'center' || align === 'right'))
          picture.attrs.align = align;
        out.push(picture);
      }
      if (here.breakAfter) out.push({ type: 'pageBreak' });
      i += 1;
    } else {
      out.push(build(here.list.level));
    }
  }
  return out;
}

function blocksOf(
  container: XmlElement,
  numbering: Map<string, boolean[]>,
  warn: Set<string>,
): EditorNode[] {
  const paras: Para[] = [];
  const flush = (out: EditorNode[]) => {
    out.push(...withLists(paras.splice(0)));
  };
  const out: EditorNode[] = [];
  const visit = (el: XmlElement) => {
    for (const child of el.children) {
      if (!isElement(child)) continue;
      if (child.name === 'w:p') paras.push(paragraphOf(child, numbering, warn));
      else if (child.name === 'w:tbl') {
        flush(out);
        out.push(tableOf(child, numbering, warn));
      } else if (child.name === 'w:sdt') visit(childNamed(child, 'w:sdtContent') ?? child);
      else if (child.name === 'w:customXml') visit(child);
    }
  };
  visit(container);
  flush(out);
  return out;
}

function tableOf(
  tbl: XmlElement,
  numbering: Map<string, boolean[]>,
  warn: Set<string>,
): EditorNode {
  type CellNode = {
    type: 'tableCell' | 'tableHeader';
    attrs?: { colspan?: number; rowspan?: number };
    content: EditorNode[];
  };
  type Cell = {
    node: CellNode;
    col: number;
    merge: string | null;
  };
  const grid: Cell[][] = [];
  for (const tr of childrenNamed(tbl, 'w:tr')) {
    const row: Cell[] = [];
    // A row Word repeats at the top of each page is the table's header row.
    const header = on(childNamed(childNamed(tr, 'w:trPr') ?? tr, 'w:tblHeader'));
    let col = 0;
    for (const tc of childrenNamed(tr, 'w:tc')) {
      const tcPr = childNamed(tc, 'w:tcPr');
      const span = Math.max(1, Number(childNamed(tcPr ?? tc, 'w:gridSpan')?.attrs['w:val'] ?? 1));
      const vMerge = childNamed(tcPr ?? tc, 'w:vMerge');
      const merge = vMerge === undefined ? null : (vMerge.attrs['w:val'] ?? 'continue');
      const content = blocksOf(tc, numbering, warn);
      row.push({
        node: {
          type: header ? 'tableHeader' : 'tableCell',
          ...(span > 1 ? { attrs: { colspan: Math.min(span, 30) } } : {}),
          content: content.length > 0 ? content : [{ type: 'paragraph' }],
        },
        col,
        merge,
      });
      col += span;
    }
    grid.push(row);
  }
  // A cell that continues a vertical merge is dropped, and the cell above it grows by one row.
  for (let r = 0; r < grid.length; r += 1) {
    for (const cell of grid[r]!) {
      if (cell.merge !== 'restart') continue;
      let span = 1;
      for (let below = r + 1; below < grid.length; below += 1) {
        const under = grid[below]!.find((c) => c.col === cell.col);
        if (under?.merge !== 'continue') break;
        span += 1;
      }
      if (span > 1) cell.node.attrs = { ...cell.node.attrs, rowspan: span };
    }
  }
  const rows = grid
    .map((row) => row.filter((cell) => cell.merge !== 'continue').map((cell) => cell.node))
    .filter((row) => row.length > 0)
    .map((cells) => ({ type: 'tableRow' as const, content: cells }));
  return {
    type: 'table',
    content:
      rows.length > 0
        ? rows
        : [
            {
              type: 'tableRow',
              content: [{ type: 'tableCell', content: [{ type: 'paragraph' }] }],
            },
          ],
  };
}

/** A Word file's body as the editor's paper. */
export function docxToEditor(bytes: Buffer): Opened {
  let parts: Map<string, Buffer>;
  try {
    parts = readZip(
      bytes,
      (name) =>
        name === DOCUMENT ||
        name === NUMBERING ||
        name === RELATIONS ||
        /^word\/(?:header|footer)\d{0,3}\.xml$/.test(name) ||
        /^word\/media\/[^/]+\.(?:png|jpe?g)$/i.test(name),
    );
  } catch {
    throw new NotAWordFile('This file could not be opened as a Word file.');
  }
  const body = parts.get(DOCUMENT);
  if (body === undefined) throw new NotAWordFile('This file has no Word body.');
  const root = parseXml(acceptWordChanges(body.toString('utf8')));
  const bodyEl = findFirst(root, 'w:body');
  if (bodyEl === undefined) throw new NotAWordFile('This file has no Word body.');
  const warn = new Set<string>();
  const targets = relationsOf(parts);
  mediaOf = (id) => {
    const target = targets.get(id);
    return target === undefined ? undefined : parts.get(wordPart(target));
  };
  const content = blocksOf(bodyEl, numberingOf(parts), warn);
  return {
    doc: { type: 'doc', content: content.length > 0 ? content : [{ type: 'paragraph' }] },
    page: pageOf(bodyEl, parts),
    warnings: [...warn],
  };
}

/** The words of a header or footer, without the page number Word fills in. */
function wordsOf(xml: Buffer): { text: string; pageNumbers: boolean } {
  const root = parseXml(acceptWordChanges(xml.toString('utf8')));
  const lines: string[] = [];
  let pageNumbers = false;
  let inField = false; // between a field's "separate" and "end", Word's own result
  let code = '';
  const walk = (el: XmlElement, line: string[]) => {
    for (const child of el.children) {
      if (!isElement(child)) continue;
      if (child.name === 'w:fldSimple') {
        if (/\b(?:PAGE|NUMPAGES)\b/.test(child.attrs['w:instr'] ?? '')) pageNumbers = true;
        continue;
      }
      if (child.name === 'w:fldChar') {
        const kind = child.attrs['w:fldCharType'];
        if (kind === 'begin') code = '';
        if (kind === 'separate') {
          if (/\b(?:PAGE|NUMPAGES)\b/.test(code)) pageNumbers = true;
          inField = true;
        }
        if (kind === 'end') inField = false;
        continue;
      }
      if (child.name === 'w:instrText') {
        code += child.children.filter((c): c is string => typeof c === 'string').join('');
        if (/\b(?:PAGE|NUMPAGES)\b/.test(code)) pageNumbers = true;
        continue;
      }
      if (child.name === 'w:t') {
        if (!inField)
          line.push(child.children.filter((c): c is string => typeof c === 'string').join(''));
        continue;
      }
      if (child.name === 'w:p') {
        const here: string[] = [];
        walk(child, here);
        lines.push(here.join(''));
        continue;
      }
      walk(child, line);
    }
  };
  walk(root, []);
  let text = lines
    .map((l) => l.trim())
    .filter((l) => l !== '')
    .join(' ');
  // Our own footer says "Page 1 of 2"; the words around the numbers are not the footer.
  if (pageNumbers)
    text = text.replace(/\s*\bPage\s+of\b\s*$/i, '').replace(/^\s*Page\s+of\s*$/i, '');
  return { text: text.slice(0, 200), pageNumbers };
}

const nearest = <K extends string>(table: Record<K, number>, value: number): K =>
  (Object.keys(table) as K[]).reduce((best, key) =>
    Math.abs(table[key] - value) < Math.abs(table[best] - value) ? key : best,
  );

/** The body's relationships: an id to the part it points at. */
function relationsOf(parts: Map<string, Buffer>): Map<string, string> {
  const targets = new Map<string, string>();
  const rels = parts.get(RELATIONS);
  if (rels === undefined) return targets;
  for (const rel of childrenNamed(
    findFirst(parseXml(rels.toString('utf8')), 'Relationships') ?? parseXml('<x/>'),
    'Relationship',
  ))
    targets.set(rel.attrs.Id ?? '', rel.attrs.Target ?? '');
  return targets;
}

/** The name inside the zip of a part a relationship points at. */
const wordPart = (target: string) => 'word/' + target.replace(/^\/?word\//, '');

/** The page of the body's last section: size, way up, margins, header, footer. */
function pageOf(body: XmlElement, parts: Map<string, Buffer>): PageLayout {
  const sect = childNamed(body, 'w:sectPr');
  if (sect === undefined) return { ...PLAIN_PAGE };
  const size = childNamed(sect, 'w:pgSz');
  const w = Number(size?.attrs['w:w'] ?? PAGE_SIZES.A4.width);
  const h = Number(size?.attrs['w:h'] ?? PAGE_SIZES.A4.height);
  const landscape = size?.attrs['w:orient'] === 'landscape' || w > h;
  const short = Math.min(w, h);
  const margin = Number(childNamed(sect, 'w:pgMar')?.attrs['w:left'] ?? MARGINS.normal);
  const page: PageLayout = {
    size:
      Math.abs(short - PAGE_SIZES.Letter.width) < Math.abs(short - PAGE_SIZES.A4.width)
        ? 'Letter'
        : 'A4',
    orientation: landscape ? 'landscape' : 'portrait',
    margins: nearest(MARGINS, Number.isFinite(margin) ? margin : MARGINS.normal),
    header: '',
    footer: '',
    pageNumbers: false,
  };
  const targets = relationsOf(parts);
  for (const kind of ['header', 'footer'] as const) {
    const refs = childrenNamed(sect, `w:${kind}Reference`);
    const ref = refs.find((r) => r.attrs['w:type'] === 'default') ?? refs[0];
    const target = targets.get(ref?.attrs['r:id'] ?? '');
    const file = target === undefined ? undefined : parts.get(wordPart(target));
    if (file === undefined) continue;
    const words = wordsOf(file);
    page[kind] = words.text;
    if (words.pageNumbers) page.pageNumbers = true;
  }
  return page;
}
