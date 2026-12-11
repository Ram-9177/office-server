import {
  AlignmentType,
  BorderStyle,
  Document,
  Footer,
  Header,
  PageBreak,
  PageNumber,
  PageOrientation,
  ShadingType,
  HeadingLevel,
  ImageRun,
  LevelFormat,
  Packer,
  Paragraph,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
  type IParagraphOptions,
  type IRunOptions,
  type ParagraphChild,
} from 'docx';
import { MARGINS, PAGE_SIZES, PLAIN_PAGE, type PageLayout } from './page';
import type { Alignment, EditorDoc, EditorNode, Inline, LineHeight } from './shape';
import { readPicture } from './picture';

/** The description Word keeps on a signature, so the app knows it again when the file is opened. */
export const SIGNATURE = 'Signature';

/**
 * Turns a paper written in the app's editor into a real Word file (Batch 32). The file opens in Word
 * as it looks in the app, and everything else in the office (versions, compare, the clean copy, print,
 * search) reads it as it reads any Word file.
 *
 * The input has passed `editorDoc` (src/editor/shape.ts): only the parts named there reach this code.
 */

const ALIGN: Record<Alignment, (typeof AlignmentType)[keyof typeof AlignmentType]> = {
  left: AlignmentType.LEFT,
  center: AlignmentType.CENTER,
  right: AlignmentType.RIGHT,
  justify: AlignmentType.JUSTIFIED,
};
const HEADING = {
  1: HeadingLevel.HEADING_1,
  2: HeadingLevel.HEADING_2,
  3: HeadingLevel.HEADING_3,
} as const;
const BULLETS = 'office-bullets';
const NUMBERS = 'office-numbers';
const CELL_BORDER = { style: BorderStyle.SINGLE, size: 4, color: '8A8F98' } as const;

/**
 * Word's own highlighter colours (Batch 36). A highlight of one of these is written as Word's
 * highlight, so Word's Highlight button knows it; any other colour is written as shading.
 */
type HighlightName = Exclude<NonNullable<IRunOptions['highlight']>, 'none'>;
export const WORD_HIGHLIGHTS: Record<HighlightName, string> = {
  yellow: '#ffff00',
  green: '#00ff00',
  cyan: '#00ffff',
  magenta: '#ff00ff',
  blue: '#0000ff',
  red: '#ff0000',
  darkBlue: '#000080',
  darkCyan: '#008080',
  darkGreen: '#008000',
  darkMagenta: '#800080',
  darkRed: '#800000',
  darkYellow: '#808000',
  darkGray: '#808080',
  lightGray: '#c0c0c0',
  black: '#000000',
  white: '#ffffff',
};
const HIGHLIGHT_NAME = new Map(
  (Object.entries(WORD_HIGHLIGHTS) as [HighlightName, string][]).map(([name, hex]) => [hex, name]),
);

function runsOf(content: readonly Inline[] | undefined): ParagraphChild[] {
  const runs: ParagraphChild[] = [];
  for (const piece of content ?? []) {
    if (piece.type === 'hardBreak') {
      runs.push(new TextRun({ break: 1 }));
      continue;
    }
    const marks = piece.marks ?? [];
    const style = marks.find((m) => m.type === 'textStyle')?.attrs;
    const size = style?.fontSize;
    const has = (type: string) => marks.some((m) => m.type === type);
    const highlight = style?.backgroundColor ?? null;
    const named = highlight === null ? undefined : HIGHLIGHT_NAME.get(highlight);
    runs.push(
      new TextRun({
        text: piece.text,
        bold: has('bold'),
        italics: has('italic'),
        ...(has('underline') ? { underline: {} } : {}),
        // Word counts font size in half-points.
        ...(size == null ? {} : { size: Number(size.slice(0, -2)) * 2 }),
        // Batch 36: the rest of Word's main marks.
        ...(has('strike') ? { strike: true } : {}),
        ...(has('superscript') ? { superScript: true } : {}),
        ...(has('subscript') && !has('superscript') ? { subScript: true } : {}),
        ...(style?.fontFamily == null ? {} : { font: style.fontFamily }),
        ...(style?.color == null ? {} : { color: style.color.slice(1).toUpperCase() }),
        ...(highlight === null
          ? {}
          : named !== undefined
            ? { highlight: named }
            : {
                shading: {
                  type: ShadingType.CLEAR,
                  color: 'auto',
                  fill: highlight.slice(1).toUpperCase(),
                },
              }),
      }),
    );
  }
  return runs;
}

/** How a paragraph sits: alignment, line spacing and indent (Batch 36). Word counts lines in 240ths. */
function alignOf(
  attrs:
    | { textAlign?: Alignment | null; lineHeight?: LineHeight | null; indent?: number | null }
    | undefined,
  inList = false,
) {
  const align = attrs?.textAlign;
  const line = attrs?.lineHeight;
  const indent = attrs?.indent;
  return {
    ...(align == null ? {} : { alignment: ALIGN[align] }),
    ...(line == null ? {} : { spacing: { line: Math.round(Number(line) * 240) } }),
    // A list keeps its own indent, by its level.
    ...(indent == null || indent === 0 || inList ? {} : { indent: { left: indent * 720 } }),
  };
}

type Block = Paragraph | Table;

/** One list keeps one numbering, so a numbered list starts at 1 and the next list starts again. */
let listNumber = 0;

function blocksOf(
  nodes: readonly EditorNode[],
  list?: { reference: string; level: number; instance: number },
): Block[] {
  const out: Block[] = [];
  for (const node of nodes) {
    switch (node.type) {
      case 'paragraph': {
        const options: IParagraphOptions = {
          children: runsOf(node.content),
          ...alignOf(node.attrs, list !== undefined),
          ...(list === undefined
            ? {}
            : {
                numbering: {
                  reference: list.reference,
                  level: list.level,
                  instance: list.instance,
                },
              }),
        };
        out.push(new Paragraph(options));
        break;
      }
      case 'image': {
        // Checked again here: nothing reaches a Word file that is not a real PNG or JPEG.
        const picture = readPicture(node.attrs.src);
        const width = node.attrs.width;
        const height = Math.max(1, Math.round((width * picture.height) / picture.width));
        const words = node.attrs.alt ?? '';
        const description = node.attrs.signature === true ? SIGNATURE : words;
        out.push(
          new Paragraph({
            ...(node.attrs.align == null ? {} : { alignment: ALIGN[node.attrs.align] }),
            children: [
              new ImageRun({
                type: picture.kind,
                data: picture.bytes,
                transformation: { width, height },
                altText: {
                  name: node.attrs.signature === true ? SIGNATURE : 'Picture',
                  title: words,
                  description,
                },
              }),
            ],
          }),
        );
        break;
      }
      case 'pageBreak':
        out.push(new Paragraph({ children: [new PageBreak()] }));
        break;
      case 'heading':
        out.push(
          new Paragraph({
            heading: HEADING[node.attrs.level],
            children: runsOf(node.content),
            ...alignOf(node.attrs),
          }),
        );
        break;
      case 'bulletList':
      case 'orderedList': {
        const reference = node.type === 'bulletList' ? BULLETS : NUMBERS;
        const level = list === undefined ? 0 : Math.min(list.level + 1, 8);
        listNumber += 1;
        const instance = list === undefined ? listNumber : list.instance;
        for (const item of node.content) {
          if (item.type !== 'listItem') continue;
          out.push(...blocksOf(item.content, { reference, level, instance }));
        }
        break;
      }
      case 'table':
        out.push(tableOf(node));
        break;
      case 'horizontalRule':
        out.push(
          new Paragraph({
            border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: '8A8F98', space: 1 } },
          }),
        );
        break;
      default:
        break;
    }
  }
  return out;
}

function tableOf(table: Extract<EditorNode, { type: 'table' }>): Table {
  const rows = table.content.filter(
    (row): row is Extract<EditorNode, { type: 'tableRow' }> => row.type === 'tableRow',
  );
  return new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    rows: rows.map(
      (row, r) =>
        new TableRow({
          tableHeader: r === 0 && row.content.every((cell) => cell.type === 'tableHeader'),
          children: row.content.map((cell) => {
            const c = cell as Extract<EditorNode, { type: 'tableCell' | 'tableHeader' }>;
            const inner = blocksOf(c.content).filter((b): b is Paragraph => b instanceof Paragraph);
            return new TableCell({
              children: inner.length > 0 ? inner : [new Paragraph('')],
              columnSpan: c.attrs?.colspan ?? 1,
              rowSpan: c.attrs?.rowspan ?? 1,
              borders: {
                top: CELL_BORDER,
                bottom: CELL_BORDER,
                left: CELL_BORDER,
                right: CELL_BORDER,
              },
              ...(c.type === 'tableHeader' ? { shading: { fill: 'EEF0F3' } } : {}),
            });
          }),
        }),
    ),
  });
}

const levels = (format: 'bullet' | 'number') =>
  Array.from({ length: 9 }, (_, level) => ({
    level,
    format: format === 'bullet' ? LevelFormat.BULLET : LevelFormat.DECIMAL,
    text: format === 'bullet' ? ['•', '◦', '▪'][level % 3]! : `%${level + 1}.`,
    alignment: AlignmentType.LEFT,
    style: { paragraph: { indent: { left: 720 * (level + 1), hanging: 360 } } },
  }));

/** The editor's paper as the bytes of a .docx file. */
export async function editorToDocx(doc: EditorDoc, page: PageLayout = PLAIN_PAGE): Promise<Buffer> {
  listNumber = 0;
  const size = PAGE_SIZES[page.size];
  const margin = MARGINS[page.margins];
  const small = { size: 18, color: '555B66' } as const;
  const footer: Paragraph[] = [];
  if (page.footer !== '')
    footer.push(
      new Paragraph({
        alignment: AlignmentType.CENTER,
        children: [new TextRun({ text: page.footer, ...small })],
      }),
    );
  if (page.pageNumbers)
    footer.push(
      new Paragraph({
        alignment: AlignmentType.CENTER,
        children: [
          new TextRun({
            children: ['Page ', PageNumber.CURRENT, ' of ', PageNumber.TOTAL_PAGES],
            ...small,
          }),
        ],
      }),
    );
  const file = new Document({
    styles: { default: { document: { run: { font: 'Calibri', size: 22 } } } },
    numbering: {
      config: [
        { reference: BULLETS, levels: levels('bullet') },
        { reference: NUMBERS, levels: levels('number') },
      ],
    },
    sections: [
      {
        properties: {
          page: {
            // docx turns the page itself for landscape: the size is given upright.
            size: {
              width: size.width,
              height: size.height,
              orientation:
                page.orientation === 'landscape'
                  ? PageOrientation.LANDSCAPE
                  : PageOrientation.PORTRAIT,
            },
            margin: { top: margin, bottom: margin, left: margin, right: margin },
          },
        },
        ...(page.header === ''
          ? {}
          : {
              headers: {
                default: new Header({
                  children: [
                    new Paragraph({
                      alignment: AlignmentType.CENTER,
                      children: [new TextRun({ text: page.header, ...small })],
                    }),
                  ],
                }),
              },
            }),
        ...(footer.length === 0 ? {} : { footers: { default: new Footer({ children: footer }) } }),
        children: blocksOf(doc.content),
      },
    ],
  });
  return Packer.toBuffer(file);
}
