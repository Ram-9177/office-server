import { describe, expect, it } from 'vitest';
import { docxToEditor } from '../../src/editor/read';
import { editorDoc, type EditorDoc } from '../../src/editor/shape';
import { editorToDocx } from '../../src/editor/write';
import { makeZip, readZip } from '../../src/text/zip';

/**
 * Batch 36 (Sri, 11 Dec 2026: "some of word main features missing"): strikethrough, superscript,
 * subscript, text colour, highlighter, the font, line spacing and indent. Each is kept inside the Word
 * file the editor writes, and comes back when a Word file is opened, so nothing is lost either way.
 */

const NOTE: EditorDoc = {
  type: 'doc',
  content: [
    {
      type: 'paragraph',
      attrs: { lineHeight: '1.5', indent: 2 },
      content: [
        { type: 'text', text: 'Old rent ', marks: [{ type: 'strike' }] },
        { type: 'text', text: 'New rent ₹2,40,000' },
        { type: 'text', text: '1', marks: [{ type: 'superscript' }] },
        { type: 'text', text: ' H' },
        { type: 'text', text: '2', marks: [{ type: 'subscript' }] },
        { type: 'text', text: 'O ' },
        {
          type: 'text',
          text: 'due on 15 Dec',
          marks: [
            { type: 'bold' },
            {
              type: 'textStyle',
              attrs: {
                color: '#c00000',
                backgroundColor: '#ffff00',
                fontFamily: 'Times New Roman',
              },
            },
          ],
        },
      ],
    },
    {
      type: 'heading',
      attrs: { level: 2, lineHeight: '2' },
      content: [
        {
          type: 'text',
          text: 'In Telugu',
          marks: [{ type: 'textStyle', attrs: { fontFamily: 'Nirmala UI' } }],
        },
      ],
    },
  ],
};

const marksOf = (doc: EditorDoc, text: string) => {
  let found: unknown;
  const walk = (nodes: readonly unknown[]) => {
    for (const node of nodes as {
      type: string;
      text?: string;
      marks?: unknown;
      content?: unknown[];
    }[]) {
      if (node.type === 'text' && node.text === text) found = node.marks;
      if (Array.isArray(node.content)) walk(node.content);
    }
  };
  walk(doc.content);
  return found as { type: string; attrs?: Record<string, unknown> }[] | undefined;
};

describe('Word’s main features, both ways', () => {
  it('pass the server’s shape as the editor sends them', () => {
    expect(editorDoc.safeParse(NOTE).success).toBe(true);
  });

  it('are written into the Word file itself', async () => {
    const bytes = await editorToDocx(editorDoc.parse(NOTE));
    const xml = readZip(bytes, (n) => n === 'word/document.xml')
      .get('word/document.xml')!
      .toString('utf8');
    expect(xml).toContain('<w:strike/>');
    expect(xml).toContain('w:vertAlign w:val="superscript"');
    expect(xml).toContain('w:vertAlign w:val="subscript"');
    expect(xml).toContain('w:color w:val="C00000"');
    expect(xml).toContain('w:highlight w:val="yellow"');
    expect(xml).toContain('w:ascii="Times New Roman"');
    expect(xml).toMatch(/w:spacing [^>]*w:line="360"/);
    expect(xml).toMatch(/w:ind [^>]*w:left="1440"/);
  });

  it('come back from the Word file as they were written', async () => {
    const back = docxToEditor(await editorToDocx(editorDoc.parse(NOTE)));
    expect(back.warnings).toEqual([]);
    expect(editorDoc.safeParse(back.doc).success).toBe(true);
    const [para, heading] = back.doc.content;
    expect(para).toMatchObject({ type: 'paragraph', attrs: { lineHeight: '1.5', indent: 2 } });
    expect(heading).toMatchObject({ type: 'heading', attrs: { level: 2, lineHeight: '2' } });
    expect(marksOf(back.doc, 'Old rent ')).toEqual([{ type: 'strike' }]);
    expect(marksOf(back.doc, '1')).toEqual([{ type: 'superscript' }]);
    expect(marksOf(back.doc, '2')).toEqual([{ type: 'subscript' }]);
    expect(marksOf(back.doc, 'due on 15 Dec')).toEqual([
      { type: 'bold' },
      {
        type: 'textStyle',
        attrs: { fontFamily: 'Times New Roman', color: '#c00000', backgroundColor: '#ffff00' },
      },
    ]);
    expect(marksOf(back.doc, 'In Telugu')).toEqual([
      { type: 'textStyle', attrs: { fontFamily: 'Nirmala UI' } },
    ]);
  });

  it('a second round trip changes nothing, so "nothing changed" is still seen', async () => {
    const once = docxToEditor(await editorToDocx(editorDoc.parse(NOTE)));
    const twice = docxToEditor(await editorToDocx(once.doc, once.page));
    expect(twice.doc).toEqual(once.doc);
  });
});

/** A Word file as Word itself writes these parts: highlight names, shading, fonts and spacing. */
function wordFile(body: string): Buffer {
  const document = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}<w:sectPr/></w:body></w:document>`;
  return makeZip({
    '[Content_Types].xml':
      '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
    'word/document.xml': document,
  });
}

describe('a Word file from outside', () => {
  it('reads Word’s highlight names and shading as the highlighter', () => {
    const opened = docxToEditor(
      wordFile(
        '<w:p><w:r><w:rPr><w:highlight w:val="green"/></w:rPr><w:t>green</w:t></w:r><w:r><w:rPr><w:shd w:val="clear" w:color="auto" w:fill="FFFF00"/></w:rPr><w:t>shaded</w:t></w:r></w:p>',
      ),
    );
    expect(marksOf(opened.doc, 'green')).toEqual([
      { type: 'textStyle', attrs: { backgroundColor: '#00ff00' } },
    ]);
    expect(marksOf(opened.doc, 'shaded')).toEqual([
      { type: 'textStyle', attrs: { backgroundColor: '#ffff00' } },
    ]);
  });

  it('keeps the words of a font the editor does not offer, in its own font', () => {
    const opened = docxToEditor(
      wordFile(
        '<w:p><w:r><w:rPr><w:rFonts w:ascii="Wingdings"/><w:color w:val="auto"/></w:rPr><w:t>plain</w:t></w:r></w:p>',
      ),
    );
    expect(marksOf(opened.doc, 'plain')).toBeUndefined();
    expect(editorDoc.safeParse(opened.doc).success).toBe(true);
  });

  it('reads line spacing to the nearest offered, and the indent in steps of half an inch', () => {
    const opened = docxToEditor(
      wordFile(
        '<w:p><w:pPr><w:spacing w:after="160" w:line="259" w:lineRule="auto"/><w:ind w:left="720"/></w:pPr><w:r><w:t>Word default</w:t></w:r></w:p><w:p><w:pPr><w:spacing w:line="480" w:lineRule="exact"/></w:pPr><w:r><w:t>exact</w:t></w:r></w:p>',
      ),
    );
    const [first, second] = opened.doc.content;
    // 259 is Word's own 1.08: nearest offered is 1.15 (276).
    expect(first).toMatchObject({ attrs: { lineHeight: '1.15', indent: 1 } });
    // An exact height is not a multiple: left as it is, not guessed.
    expect((second as { attrs?: { lineHeight?: string } }).attrs?.lineHeight).toBeUndefined();
  });
});

describe('what is refused', () => {
  const one = (attrs: Record<string, unknown>, marks: unknown[] = []) => ({
    type: 'doc',
    content: [{ type: 'paragraph', attrs, content: [{ type: 'text', text: 'x', marks }] }],
  });
  it.each([
    ['a colour by name', one({}, [{ type: 'textStyle', attrs: { color: 'red' } }])],
    [
      'a colour with a script in it',
      one({}, [{ type: 'textStyle', attrs: { color: '#fff;background:url(x)' } }]),
    ],
    [
      'a font that is not offered',
      one({}, [{ type: 'textStyle', attrs: { fontFamily: 'Comic Sans MS' } }]),
    ],
    [
      'a highlight that is not a colour',
      one({}, [{ type: 'textStyle', attrs: { backgroundColor: 'url(x)' } }]),
    ],
    ['line spacing not offered', one({ lineHeight: '3' })],
    ['an indent past eight steps', one({ indent: 9 })],
    ['an indent below zero', one({ indent: -1 })],
    ['an unknown mark', one({}, [{ type: 'link', attrs: { href: 'https://x.example' } }])],
  ])('%s', (_name, doc) => {
    expect(editorDoc.safeParse(doc).success).toBe(false);
  });
});
