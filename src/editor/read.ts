import { acceptWordChanges } from '../text/clean';
import { readZip } from '../text/zip';
import {
  FONT_SIZES,
  type Alignment,
  type EditorDoc,
  type EditorNode,
  type Inline,
  type Mark,
} from './shape';
import { childNamed, childrenNamed, findFirst, isElement, parseXml, type XmlElement } from './xml';

// The two parts of a Word file the editor reads.
const DOCUMENT = 'word/document.xml';
const NUMBERING = 'word/numbering.xml';

/**
 * Opens a Word file in the app's editor (Batch 32): headings, paragraphs, bold, italic, underline,
 * font size, alignment, lists and tables come across. Open tracked changes are accepted first, as the
 * clean copy does. What the editor cannot show yet is named in `warnings`, so the person is told before
 * they save over it; nothing is dropped without a word.
 */

export interface Opened {
  doc: EditorDoc;
  /** Plain sentences, one per kind of part the editor does not show yet. */
  warnings: string[];
}

export class NotAWordFile extends Error {}

const WARN = {
  picture: 'Pictures in this paper are not shown in the editor yet. Saving here leaves them out.',
  textBox: 'Text boxes and shapes are not shown in the editor yet. Saving here leaves them out.',
  pageBreak: 'Page breaks are not kept by the editor yet. Saving here joins the pages.',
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
  const half = Number(childNamed(rPr, 'w:sz')?.attrs['w:val']);
  if (Number.isFinite(half) && (FONT_SIZES as readonly number[]).includes(half / 2)) {
    marks.push({ type: 'textStyle', attrs: { fontSize: `${half / 2}pt` } });
  }
  return marks;
}

const sameMarks = (a: Mark[] | undefined, b: Mark[] | undefined) =>
  JSON.stringify(a ?? []) === JSON.stringify(b ?? []);

function inlineOf(p: XmlElement, warn: Set<string>): Inline[] {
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
              if (part.attrs['w:type'] === 'page') warn.add(WARN.pageBreak);
              else out.push({ type: 'hardBreak' });
            } else if (part.name === 'w:drawing' || part.name === 'w:pict') warn.add(WARN.picture);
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
}

function paragraphOf(p: XmlElement, numbering: Map<string, boolean[]>, warn: Set<string>): Para {
  const pPr = childNamed(p, 'w:pPr');
  const style = childNamed(pPr ?? p, 'w:pStyle')?.attrs['w:val'] ?? '';
  const align = ALIGN[childNamed(pPr ?? p, 'w:jc')?.attrs['w:val'] ?? ''];
  const content = inlineOf(p, warn);
  const textAlign = align === undefined || align === 'left' ? undefined : align;
  const heading = /^(?:Heading([1-9])|Title)$/i.exec(style);
  let node: EditorNode;
  if (heading !== null) {
    const level = Math.min(Number(heading[1] ?? 1), 3) as 1 | 2 | 3;
    node = {
      type: 'heading',
      attrs: { level, ...(textAlign === undefined ? {} : { textAlign }) },
      ...(content.length === 0 ? {} : { content }),
    };
  } else {
    node = {
      type: 'paragraph',
      ...(textAlign === undefined ? {} : { attrs: { textAlign } }),
      ...(content.length === 0 ? {} : { content }),
    };
  }
  const numPr = pPr === undefined ? undefined : childNamed(pPr, 'w:numPr');
  const numId = numPr === undefined ? undefined : childNamed(numPr, 'w:numId')?.attrs['w:val'];
  if (numPr === undefined || numId === undefined || numId === '0') return { node, list: null };
  const level = Math.min(Number(childNamed(numPr, 'w:ilvl')?.attrs['w:val'] ?? 0), 8);
  const ordered = numbering.get(numId)?.[level] ?? false;
  return { node, list: { numId, level, ordered } };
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
      items.push({ type: 'listItem', content: [here.node] });
      i += 1;
    }
    return { type: first.ordered ? 'orderedList' : 'bulletList', content: items };
  };
  while (i < paras.length) {
    const here = paras[i]!;
    if (here.list === null) {
      out.push(here.node);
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
    parts = readZip(bytes, (name) => name === 'word/document.xml' || name === 'word/numbering.xml');
  } catch {
    throw new NotAWordFile('This file could not be opened as a Word file.');
  }
  const body = parts.get(DOCUMENT);
  if (body === undefined) throw new NotAWordFile('This file has no Word body.');
  const root = parseXml(acceptWordChanges(body.toString('utf8')));
  const bodyEl = findFirst(root, 'w:body');
  if (bodyEl === undefined) throw new NotAWordFile('This file has no Word body.');
  const warn = new Set<string>();
  const content = blocksOf(bodyEl, numberingOf(parts), warn);
  return {
    doc: { type: 'doc', content: content.length > 0 ? content : [{ type: 'paragraph' }] },
    warnings: [...warn],
  };
}
