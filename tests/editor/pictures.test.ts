import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PICTURE_LIMITS, readPicture } from '../../src/editor/picture';
import { docxToEditor } from '../../src/editor/read';
import { editorDoc } from '../../src/editor/shape';
import { editorToDocx } from '../../src/editor/write';

/** Batch 34: pictures and signatures in the office's editor. */
const fixture = (name: string) => readFileSync(join(__dirname, '..', 'fixtures', name));
const address = (kind: 'png' | 'jpeg', bytes: Buffer) =>
  `data:image/${kind};base64,${bytes.toString('base64')}`;
const SEAL = address('png', fixture('seal.png'));
const PHOTO = address('jpeg', fixture('photo.jpg'));
const SIGN = address('png', fixture('sign.png'));
const words = (text: string) => ({ type: 'paragraph', content: [{ type: 'text', text }] });
const picture = (attrs: Record<string, unknown>) => ({ type: 'image', attrs });

describe('a picture is checked by what its bytes are', () => {
  it('a real PNG and a real JPEG are read with their size in pixels', () => {
    expect(readPicture(SEAL)).toMatchObject({ kind: 'png', width: 400, height: 200 });
    expect(readPicture(PHOTO)).toMatchObject({ kind: 'jpg', width: 300, height: 200 });
  });

  it('refuses SVG, GIF, a GIF called a PNG, a JPEG called a PNG, junk and a picture over 5 MB', () => {
    const svg = `data:image/svg+xml;base64,${Buffer.from('<svg onload="alert(1)"/>').toString('base64')}`;
    expect(() => readPicture(svg)).toThrow('PNG or a JPEG');
    expect(() => readPicture(address('png', fixture('dot.gif')))).toThrow('not really');
    expect(() => readPicture(address('png', fixture('photo.jpg')))).toThrow('not really');
    expect(() => readPicture('data:image/png;base64,AAAA')).toThrow('not really');
    expect(() => readPicture('javascript:alert(1)')).toThrow();
    const huge = Buffer.concat([fixture('seal.png'), Buffer.alloc(PICTURE_LIMITS.bytes)]);
    expect(() => readPicture(address('png', huge))).toThrow('5 MB');
  });
});

describe('pictures in a paper', () => {
  it('go into the Word file and come back: place, width, alignment, words and the signature', async () => {
    const doc = editorDoc.parse({
      type: 'doc',
      content: [
        words('With the seal'),
        picture({ src: SEAL, width: 200, align: 'center', alt: 'The office seal' }),
        picture({ src: PHOTO, width: 300 }),
        words('Yours faithfully'),
        picture({ src: SIGN, width: 180, signature: true }),
        words('K. V. K. Rao'),
      ],
    });
    const back = docxToEditor(await editorToDocx(doc));
    expect(back.warnings).toEqual([]);
    expect(back.doc.content.map((n) => n.type)).toEqual([
      'paragraph',
      'image',
      'image',
      'paragraph',
      'image',
      'paragraph',
    ]);
    const [seal, photo, sign] = back.doc.content.filter((n) => n.type === 'image');
    expect(seal).toMatchObject({ attrs: { width: 200, align: 'center', alt: 'The office seal' } });
    expect(photo).toMatchObject({ attrs: { width: 300 } });
    expect(sign).toMatchObject({ attrs: { width: 180, signature: true } });
    // The bytes are the same picture: what was added is what is kept.
    expect(readPicture((seal as { attrs: { src: string } }).attrs.src).bytes).toEqual(
      fixture('seal.png'),
    );
  });

  it('a paper is refused with a picture that is not real, too many pictures, or a width off the page', () => {
    const bad = (content: unknown[]) => editorDoc.safeParse({ type: 'doc', content }).success;
    const svg = `data:image/svg+xml;base64,${Buffer.from('<svg/>').toString('base64')}`;
    expect(bad([picture({ src: svg, width: 100 })])).toBe(false);
    expect(bad([picture({ src: SEAL, width: 2000 })])).toBe(false);
    expect(bad([picture({ src: SEAL, width: 100, onload: 'x' })])).toBe(false);
    expect(bad(Array.from({ length: 21 }, () => picture({ src: SEAL, width: 100 })))).toBe(false);
    expect(bad(Array.from({ length: 20 }, () => picture({ src: SEAL, width: 100 })))).toBe(true);
  });

  it('a picture inside a table cell is kept', async () => {
    const doc = editorDoc.parse({
      type: 'doc',
      content: [
        {
          type: 'table',
          content: [
            {
              type: 'tableRow',
              content: [
                { type: 'tableCell', content: [words('Signed')] },
                {
                  type: 'tableCell',
                  content: [picture({ src: SIGN, width: 120, signature: true })],
                },
              ],
            },
          ],
        },
      ],
    });
    const back = docxToEditor(await editorToDocx(doc));
    expect(JSON.stringify(back.doc)).toContain('"signature":true');
  });
});
