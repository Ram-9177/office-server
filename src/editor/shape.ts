import { z } from 'zod';
import { PICTURE_LIMITS, PictureRefused, readPicture } from './picture';

/**
 * The shape of a paper written in the app's own editor (Batch 32, Sri, 11 Dec 2026: "the user should
 * not depend on outside"). It is the editor's JSON, cut down to the parts the office uses: headings,
 * paragraphs, bold, italic, underline, font size, alignment, lists and tables.
 *
 * Every save is checked against this shape on the server, strictly: a part that is not named here is
 * refused, so nothing but these parts can ever reach a Word file the app writes. There is no HTML here
 * and no link to anywhere: the editor's JSON is turned into a real .docx (src/editor/write.ts).
 */

/** Limits, so one save cannot be made to cost the server much. */
export const EDITOR_LIMITS = {
  /** Every part of the paper, all levels together. */
  parts: 20_000,
  /** Letters in one piece of text. */
  textLetters: 20_000,
  /** How deep lists and tables may sit inside each other. */
  depth: 12,
  /** Rows and columns of one table. */
  tableRows: 500,
  tableColumns: 30,
} as const;

const alignment = z.enum(['left', 'center', 'right', 'justify']);

/**
 * Batch 36 (Sri, 11 Dec 2026): the fonts offered, as Word names them. They are on every Windows machine;
 * the screen shows them with the computer's own fonts, never one loaded from another site. Nirmala UI
 * writes Telugu and Hindi.
 */
export const FONTS = [
  'Calibri',
  'Arial',
  'Times New Roman',
  'Cambria',
  'Georgia',
  'Verdana',
  'Nirmala UI',
] as const;
/** Line spacing offered, as Word offers it: a multiple of one line. */
export const LINE_HEIGHTS = ['1', '1.15', '1.5', '2'] as const;
/** Indent steps of half an inch, as Word's "Increase indent". */
export const MOST_INDENT = 8;
/** A colour is #rrggbb and nothing else: no names, no CSS, so nothing else can ride in with it. */
const colour = z
  .string()
  .regex(/^#[0-9a-f]{6}$/, { error: 'A colour is written as # and six figures, like #c00000.' });
/** Font sizes offered, in points, as Word offers them. */
export const FONT_SIZES = [9, 10, 11, 12, 14, 16, 18, 20, 24, 28] as const;

const mark = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('bold') }),
  z.strictObject({ type: z.literal('italic') }),
  z.strictObject({ type: z.literal('underline') }),
  z.strictObject({ type: z.literal('strike') }),
  z.strictObject({ type: z.literal('subscript') }),
  z.strictObject({ type: z.literal('superscript') }),
  z.strictObject({
    type: z.literal('textStyle'),
    attrs: z
      .strictObject({
        fontSize: z
          .string()
          .regex(/^\d{1,2}pt$/, { error: 'A font size is a number of points, like 12pt.' })
          .refine((size) => (FONT_SIZES as readonly number[]).includes(Number(size.slice(0, -2))), {
            error: 'Pick a font size from the list.',
          })
          .nullable()
          .optional(),
        fontFamily: z.enum(FONTS, { error: 'Pick a font from the list.' }).nullable().optional(),
        color: colour.nullable().optional(),
        backgroundColor: colour.nullable().optional(),
      })
      .optional(),
  }),
]);

const textNode = z.strictObject({
  type: z.literal('text'),
  text: z
    .string()
    .min(1)
    .max(EDITOR_LIMITS.textLetters, { error: 'A piece of text is too long for one paragraph.' }),
  marks: z.array(mark).max(8).optional(),
});
const hardBreak = z.strictObject({ type: z.literal('hardBreak') });
const inline = z.union([textNode, hardBreak]);

/** How a paragraph sits (Batch 36): line spacing and indent, beside its alignment. */
const paragraphSettings = {
  textAlign: alignment.nullable().optional(),
  lineHeight: z
    .enum(LINE_HEIGHTS, { error: 'Pick a line spacing from the list.' })
    .nullable()
    .optional(),
  indent: z.number().int().min(0).max(MOST_INDENT).nullable().optional(),
};
const blockAttrs = z.strictObject(paragraphSettings).optional();
export type LineHeight = (typeof LINE_HEIGHTS)[number];
export type Font = (typeof FONTS)[number];
interface ParagraphSettings {
  textAlign?: Alignment | null;
  lineHeight?: LineHeight | null;
  indent?: number | null;
}

export type EditorNode =
  | { type: 'paragraph'; attrs?: ParagraphSettings; content?: Inline[] }
  | {
      type: 'heading';
      attrs: { level: 1 | 2 | 3 } & ParagraphSettings;
      content?: Inline[];
    }
  | { type: 'bulletList' | 'orderedList'; attrs?: { start?: number }; content: EditorNode[] }
  | { type: 'listItem'; content: EditorNode[] }
  | { type: 'table'; content: EditorNode[] }
  | { type: 'tableRow'; content: EditorNode[] }
  | {
      type: 'tableCell' | 'tableHeader';
      attrs?: { colspan?: number; rowspan?: number; colwidth?: number[] | null };
      content: EditorNode[];
    }
  | { type: 'horizontalRule' }
  | { type: 'pageBreak' }
  | {
      type: 'image';
      attrs: {
        src: string;
        width: number;
        align?: 'left' | 'center' | 'right' | null;
        alt?: string | null;
        signature?: boolean | null;
      };
    };
export type Alignment = z.infer<typeof alignment>;
export type Inline = z.infer<typeof inline>;
export type Mark = z.infer<typeof mark>;

const block: z.ZodType<EditorNode> = z.lazy(() =>
  z.discriminatedUnion('type', [
    z.strictObject({
      type: z.literal('paragraph'),
      attrs: blockAttrs,
      content: z.array(inline).optional(),
    }),
    z.strictObject({
      type: z.literal('heading'),
      attrs: z.strictObject({
        level: z.union([z.literal(1), z.literal(2), z.literal(3)]),
        ...paragraphSettings,
      }),
      content: z.array(inline).optional(),
    }),
    z.strictObject({
      type: z.literal('bulletList'),
      attrs: z.strictObject({}).optional(),
      content: z.array(listItem).min(1),
    }),
    z.strictObject({
      type: z.literal('orderedList'),
      attrs: z
        .strictObject({
          start: z.number().int().min(1).max(10_000).optional(),
          type: z.string().max(4).nullable().optional(),
        })
        .optional(),
      content: z.array(listItem).min(1),
    }),
    z.strictObject({
      type: z.literal('table'),
      content: z.array(tableRow).min(1).max(EDITOR_LIMITS.tableRows),
    }),
    z.strictObject({ type: z.literal('horizontalRule') }),
    // A new page starts here (Batch 33).
    z.strictObject({ type: z.literal('pageBreak') }),
    // A picture or a signature (Batch 34). Its bytes are checked in the paper's own check below.
    z.strictObject({
      type: z.literal('image'),
      attrs: z.strictObject({
        src: z.string().max(Math.ceil((PICTURE_LIMITS.bytes * 4) / 3) + 40, {
          error: 'A picture can be at most 5 MB. Make it smaller and add it again.',
        }),
        width: z.number().int().min(PICTURE_LIMITS.minWidth).max(PICTURE_LIMITS.maxWidth),
        align: z.enum(['left', 'center', 'right']).nullable().optional(),
        alt: z
          .string()
          .max(150)
          .refine((text) => ![...text].some((letter) => letter.charCodeAt(0) < 32))
          .nullable()
          .optional(),
        signature: z.boolean().nullable().optional(),
      }),
    }),
  ]),
);

const listItem: z.ZodType<EditorNode> = z.lazy(() =>
  z.strictObject({ type: z.literal('listItem'), content: z.array(block).min(1) }),
);

const cellAttrs = z
  .strictObject({
    colspan: z.number().int().min(1).max(EDITOR_LIMITS.tableColumns).optional(),
    rowspan: z.number().int().min(1).max(EDITOR_LIMITS.tableRows).optional(),
    // The editor's own cell alignment setting.
    align: alignment.nullable().optional(),
    colwidth: z
      .array(z.number().int().min(10).max(2000))
      .max(EDITOR_LIMITS.tableColumns)
      .nullable()
      .optional(),
  })
  .optional();
const tableCell: z.ZodType<EditorNode> = z.lazy(() =>
  z.strictObject({
    type: z.enum(['tableCell', 'tableHeader']),
    attrs: cellAttrs,
    content: z.array(block).min(1),
  }),
);
const tableRow: z.ZodType<EditorNode> = z.lazy(() =>
  z.strictObject({
    type: z.literal('tableRow'),
    content: z.array(tableCell).min(1).max(EDITOR_LIMITS.tableColumns),
  }),
);

export const editorDoc = z
  .strictObject({ type: z.literal('doc'), content: z.array(block).max(EDITOR_LIMITS.parts) })
  .superRefine((doc, ctx) => {
    let parts = 0;
    let pictures = 0;
    let pictureBytes = 0;
    const walk = (nodes: readonly unknown[], depth: number) => {
      if (depth > EDITOR_LIMITS.depth) {
        ctx.addIssue({
          code: 'custom',
          message: 'Lists and tables sit too deep inside each other. Flatten some of them.',
        });
        return;
      }
      for (const node of nodes) {
        parts += 1;
        const image = node as { type?: string; attrs?: { src?: string } };
        if (image.type === 'image' && typeof image.attrs?.src === 'string') {
          pictures += 1;
          try {
            pictureBytes += readPicture(image.attrs.src).bytes.length;
          } catch (err) {
            if (!(err instanceof PictureRefused)) throw err;
            ctx.addIssue({ code: 'custom', message: err.message });
          }
        }
        const inner = (node as { content?: unknown[] }).content;
        if (Array.isArray(inner)) walk(inner, depth + 1);
      }
    };
    walk(doc.content, 0);
    if (pictures > PICTURE_LIMITS.count)
      ctx.addIssue({ code: 'custom', message: 'A paper can hold at most 20 pictures.' });
    if (pictureBytes > PICTURE_LIMITS.totalBytes)
      ctx.addIssue({
        code: 'custom',
        message: 'The pictures in this paper come to more than 20 MB. Use smaller pictures.',
      });
    if (parts > EDITOR_LIMITS.parts) {
      ctx.addIssue({
        code: 'custom',
        message: 'This paper is too long to save from the editor. Split it into two papers.',
      });
    }
  });
export type EditorDoc = z.infer<typeof editorDoc>;
