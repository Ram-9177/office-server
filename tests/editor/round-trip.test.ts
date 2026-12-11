import { pageLayout, PLAIN_PAGE } from '../../src/editor/page';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { docxToEditor } from '../../src/editor/read';
import { editorDoc, type EditorDoc } from '../../src/editor/shape';
import { editorToDocx } from '../../src/editor/write';
import { parseXml, XmlRefused } from '../../src/editor/xml';
import { extractText } from '../../src/text/extract';

/** A letter with every part of part 1: headings, marks, sizes, alignment, nested lists and a table. */
const LETTER: EditorDoc = {
  type: 'doc',
  content: [
    {
      type: 'heading',
      attrs: { level: 1, textAlign: 'center' },
      content: [{ type: 'text', text: 'Renewal of the fire NOC' }],
    },
    {
      type: 'paragraph',
      content: [
        { type: 'text', text: 'To the ' },
        { type: 'text', text: 'District Fire Officer', marks: [{ type: 'bold' }] },
        { type: 'text', text: ', Guntur.' },
      ],
    },
    {
      type: 'paragraph',
      attrs: { textAlign: 'justify' },
      content: [
        { type: 'text', text: 'Urgent', marks: [{ type: 'italic' }, { type: 'underline' }] },
        {
          type: 'text',
          text: ' and in 14 point',
          marks: [{ type: 'textStyle', attrs: { fontSize: '14pt' } }],
        },
      ],
    },
    {
      type: 'orderedList',
      content: [
        {
          type: 'listItem',
          content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Block A' }] }],
        },
        {
          type: 'listItem',
          content: [
            { type: 'paragraph', content: [{ type: 'text', text: 'Block B' }] },
            {
              type: 'bulletList',
              content: [
                {
                  type: 'listItem',
                  content: [
                    { type: 'paragraph', content: [{ type: 'text', text: 'ground floor' }] },
                  ],
                },
              ],
            },
          ],
        },
      ],
    },
    {
      type: 'table',
      content: [
        {
          type: 'tableRow',
          content: [
            {
              type: 'tableHeader',
              content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Block' }] }],
            },
            {
              type: 'tableHeader',
              content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Extinguishers' }] }],
            },
          ],
        },
        {
          type: 'tableRow',
          content: [
            {
              type: 'tableCell',
              attrs: { rowspan: 2 },
              content: [{ type: 'paragraph', content: [{ type: 'text', text: 'A and B' }] }],
            },
            {
              type: 'tableCell',
              content: [{ type: 'paragraph', content: [{ type: 'text', text: '12' }] }],
            },
          ],
        },
        {
          type: 'tableRow',
          content: [
            {
              type: 'tableCell',
              content: [{ type: 'paragraph', content: [{ type: 'text', text: '8' }] }],
            },
          ],
        },
        {
          type: 'tableRow',
          content: [
            {
              type: 'tableCell',
              attrs: { colspan: 2 },
              content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Total 20' }] }],
            },
          ],
        },
      ],
    },
  ],
};

/** The words of every part, in order: what a reader of the paper would read. */
const words = (doc: EditorDoc): string[] => {
  const out: string[] = [];
  const walk = (nodes: readonly unknown[]) => {
    for (const node of nodes as { type: string; text?: string; content?: unknown[] }[]) {
      if (node.type === 'text' && node.text !== undefined) out.push(node.text);
      if (Array.isArray(node.content)) walk(node.content);
    }
  };
  walk(doc.content);
  return out;
};

describe('the editor and Word, both ways', () => {
  it('a letter written in the editor is a real .docx that every reader of the office reads', async () => {
    const bytes = await editorToDocx(editorDoc.parse(LETTER));
    expect(bytes.subarray(0, 2).toString()).toBe('PK');
    const read = extractText(bytes, 'docx');
    expect(read.state).toBe('read');
    expect(read.text).toContain('District Fire Officer');
    expect(read.text).toContain('Total 20');
  });

  it('comes back from Word as it was written: headings, marks, sizes, alignment, lists, merged cells', async () => {
    const back = docxToEditor(await editorToDocx(LETTER));
    expect(back.warnings).toEqual([]);
    expect(editorDoc.safeParse(back.doc).success).toBe(true);
    expect(words(back.doc).join('')).toBe(words(LETTER).join(''));
    const [heading, to, urgent, list, table] = back.doc.content;
    expect(heading).toMatchObject({ type: 'heading', attrs: { level: 1, textAlign: 'center' } });
    expect(to).toMatchObject({
      content: [
        { text: 'To the ' },
        { text: 'District Fire Officer', marks: [{ type: 'bold' }] },
        { text: ', Guntur.' },
      ],
    });
    expect(urgent).toMatchObject({ attrs: { textAlign: 'justify' } });
    expect(JSON.stringify(urgent)).toContain('"fontSize":"14pt"');
    expect(JSON.stringify(urgent)).toContain('"italic"');
    expect(list).toMatchObject({
      type: 'orderedList',
      content: [{}, { content: [{}, { type: 'bulletList' }] }],
    });
    expect(table).toMatchObject({
      type: 'table',
      content: [
        // The header row stays a header row, so Word repeats it on each page and it stays bold.
        { content: [{ type: 'tableHeader' }, { type: 'tableHeader' }] },
        { content: [{ attrs: { rowspan: 2 } }, {}] },
        { content: [{}] },
        { content: [{ attrs: { colspan: 2 } }] },
      ],
    });
  });

  it('opens a real Word letter, with its open suggestions accepted', () => {
    const opened = docxToEditor(readFileSync('tests/fixtures/reply-to-the-fire-services.docx'));
    expect(editorDoc.safeParse(opened.doc).success).toBe(true);
    expect(words(opened.doc).join(' ')).toContain('Fire Officer');
  });
});

describe('a real save from the editor in the browser', () => {
  // Captured from the editor in Chrome (heading, bold, a numbered list, a table): what the screen really
  // sends, so the server's shape and the editor can never drift apart unseen.
  const sent = JSON.parse(
    readFileSync('tests/fixtures/editor-save-from-the-browser.json', 'utf8'),
  ) as unknown;

  it('passes the server’s shape, becomes a Word file, and reads back with the same words', async () => {
    const parsed = editorDoc.safeParse(sent);
    expect(parsed.success).toBe(true);
    if (!parsed.success) return;
    const back = docxToEditor(await editorToDocx(parsed.data));
    expect(words(back.doc).join('')).toBe(words(parsed.data).join(''));
  });
});

describe('what the editor refuses', () => {
  it('a part that is not on the list, such as raw HTML or a script, is refused', () => {
    for (const bad of [
      { type: 'doc', content: [{ type: 'html', text: '<script>alert(1)</script>' }] },
      { type: 'doc', content: [{ type: 'paragraph', attrs: { onclick: 'x' } }] },
      {
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            content: [
              {
                type: 'text',
                text: 'a',
                marks: [{ type: 'link', attrs: { href: 'javascript:x' } }],
              },
            ],
          },
        ],
      },
      {
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            content: [
              {
                type: 'text',
                text: 'a',
                marks: [{ type: 'textStyle', attrs: { fontSize: '400pt' } }],
              },
            ],
          },
        ],
      },
    ]) {
      expect(editorDoc.safeParse(bad).success).toBe(false);
    }
  });

  it('a paper nested too deep, or with too many parts, is refused', () => {
    let deep: unknown = { type: 'paragraph' };
    for (let i = 0; i < 20; i += 1)
      deep = { type: 'bulletList', content: [{ type: 'listItem', content: [deep] }] };
    expect(editorDoc.safeParse({ type: 'doc', content: [deep] }).success).toBe(false);
    const many = Array.from({ length: 20_001 }, () => ({ type: 'paragraph' }));
    expect(editorDoc.safeParse({ type: 'doc', content: many }).success).toBe(false);
  });

  it('a Word file that declares entities is refused, so nothing expands or is fetched', () => {
    expect(() =>
      parseXml(
        '<?xml version="1.0"?><!DOCTYPE x [<!ENTITY a SYSTEM "file:///etc/passwd">]><x>&a;</x>',
      ),
    ).toThrow(XmlRefused);
  });
});

describe('the page (Batch 33)', () => {
  const words = (text: string) => ({
    type: 'paragraph' as const,
    content: [{ type: 'text' as const, text }],
  });

  it('keeps page breaks, size, way up, margins, top and bottom lines and page numbers', async () => {
    const doc = editorDoc.parse({
      type: 'doc',
      content: [words('Page one'), { type: 'pageBreak' }, words('Page two')],
    });
    const page = pageLayout.parse({
      size: 'Letter',
      orientation: 'landscape',
      margins: 'narrow',
      header: "Chairman's Office — Confidential",
      footer: 'St. Mary’s Group',
      pageNumbers: true,
    });
    const bytes = await editorToDocx(doc, page);
    const back = docxToEditor(bytes);
    expect(back.doc.content.map((n) => n.type)).toEqual(['paragraph', 'pageBreak', 'paragraph']);
    expect(back.page).toEqual(page);
    expect(back.warnings).toEqual([]);
  });

  it('a paper with no page settings opens as plain A4', async () => {
    const back = docxToEditor(
      await editorToDocx(editorDoc.parse({ type: 'doc', content: [words('x')] })),
    );
    expect(back.page).toEqual(PLAIN_PAGE);
  });

  it('page numbers alone come back with an empty footer', async () => {
    const page = { ...PLAIN_PAGE, pageNumbers: true };
    const back = docxToEditor(
      await editorToDocx(editorDoc.parse({ type: 'doc', content: [words('x')] }), page),
    );
    expect(back.page).toEqual(page);
  });

  it('refuses a top line too long, or with control letters, and unknown settings', () => {
    expect(pageLayout.safeParse({ ...PLAIN_PAGE, header: 'x'.repeat(201) }).success).toBe(false);
    expect(pageLayout.safeParse({ ...PLAIN_PAGE, footer: 'a\u0007b' }).success).toBe(false);
    expect(pageLayout.safeParse({ ...PLAIN_PAGE, size: 'A3' }).success).toBe(false);
    expect(pageLayout.safeParse({ ...PLAIN_PAGE, link: 'http://x' }).success).toBe(false);
  });
});
