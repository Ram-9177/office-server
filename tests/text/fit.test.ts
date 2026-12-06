import { describe, expect, it } from 'vitest';
import { makeDocx } from '../../src/text/extract';
import {
  alignByRules,
  alignParagraph,
  fitBody,
  fitParagraphsOf,
  fitWord,
  readAlignPlan,
  topLevelParagraphs,
} from '../../src/text/fit';
import { intoLetterhead } from '../../src/text/layout';
import { makeZip, readZip } from '../../src/text/zip';

/** Batch 19: a paper fitted to its letterhead and aligned, with every word kept. */
const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const p = (text: string, props = '') => `<w:p>${props}<w:r><w:t>${text}</w:t></w:r></w:p>`;
const docOf = (body: string) => {
  const base = readZip(makeDocx(['x']), () => true);
  const out: Record<string, Buffer | string> = {};
  for (const [name, part] of base) out[name] = part;
  out['word/document.xml'] =
    `<?xml version="1.0"?><w:document ${W}><w:body>${body}<w:sectPr><w:pgMar w:left="720"/></w:sectPr></w:body></w:document>`;
  return makeZip(out);
};
const xmlOf = (bytes: Buffer) =>
  readZip(bytes, (n) => n === 'word/document.xml')
    .get('word/document.xml')
    ?.toString('utf8') ?? '';
const words = (xml: string) => [...xml.matchAll(/<w:t[^>]*>([^<]*)<\/w:t>/g)].map((m) => m[1]);

describe('the paragraphs that stand on their own', () => {
  it('passes over a table whole, nested tables too, and counts empty paragraphs', () => {
    const body = `${p('Ref: 12')}<w:p/><w:tbl><w:tr><w:tc>${p('in a cell')}<w:tbl><w:tr><w:tc>${p('deeper')}</w:tc></w:tr></w:tbl></w:tc></w:tr></w:tbl>${p('After the table')}`;
    const spans = topLevelParagraphs(body);
    expect(spans.map((s) => body.slice(s.start, s.end))).toEqual([
      p('Ref: 12'),
      '<w:p/>',
      p('After the table'),
    ]);
    expect(fitParagraphsOf(docOf(body))).toEqual(['Ref: 12', '', 'After the table']);
  });
});

describe('aligning a paragraph', () => {
  it('puts the alignment where Word expects it, before the run properties, and replaces an old one', () => {
    expect(
      alignParagraph(
        '<w:p><w:pPr><w:spacing w:after="0"/><w:jc w:val="left"/><w:rPr><w:b/></w:rPr></w:pPr><w:r><w:t>x</w:t></w:r></w:p>',
        'right',
      ),
    ).toBe(
      '<w:p><w:pPr><w:spacing w:after="0"/><w:jc w:val="right"/><w:rPr><w:b/></w:rPr></w:pPr><w:r><w:t>x</w:t></w:r></w:p>',
    );
    expect(alignParagraph('<w:p><w:r><w:t>x</w:t></w:r></w:p>', 'justify')).toBe(
      '<w:p><w:pPr><w:jc w:val="both"/></w:pPr><w:r><w:t>x</w:t></w:r></w:p>',
    );
    expect(alignParagraph('<w:p/>', 'center')).toBe(
      '<w:p><w:pPr><w:jc w:val="center"/></w:pPr></w:p>',
    );
  });
});

describe('fitting the body', () => {
  it('makes a table as wide as the page, pulls in a deep indent, and drops a page break at the start', () => {
    const body = `${p('Title', '<w:pPr><w:pageBreakBefore/></w:pPr>')}${p('Quote', '<w:pPr><w:ind w:left="4000" w:firstLine="200"/></w:pPr>')}<w:tbl><w:tblPr><w:tblW w:w="12000" w:type="dxa"/><w:tblInd w:w="500" w:type="dxa"/><w:tblLayout w:type="fixed"/></w:tblPr><w:tr><w:tc>${p('Cell')}</w:tc></w:tr></w:tbl>`;
    const fitted = fitBody(body, null);
    expect(fitted).toContain('<w:tblW w:w="5000" w:type="pct"/>');
    expect(fitted).not.toMatch(/tblInd|tblLayout|pageBreakBefore/);
    expect(fitted).toContain('<w:ind w:left="1440" w:firstLine="200"/>');
    expect(words(fitted)).toEqual(words(body));
  });

  it('aligns only the paragraphs named, and never a paragraph inside a table', () => {
    const body = `${p('6 December 2026')}<w:tbl><w:tr><w:tc>${p('cell')}</w:tc></w:tr></w:tbl>${p('Body')}`;
    const fitted = fitBody(body, ['right', 'justify']);
    expect(fitted).toContain(`${p('6 December 2026', '<w:pPr><w:jc w:val="right"/></w:pPr>')}`);
    expect(fitted).toContain(`<w:tc>${p('cell')}</w:tc>`);
    expect(fitted).toContain(p('Body', '<w:pPr><w:jc w:val="both"/></w:pPr>'));
  });

  it('on a letterhead and on a plain paper, the words stay exactly the same', () => {
    const paper = docOf(
      `${p('Sub: Hostel rent')}${p('The rent is ₹2,40,000 a month &amp; more.')}`,
    );
    const head = docOf(`${p('MADE-UP TRUST')}${p('{{letter}}')}`);
    const on = intoLetterhead(paper, head, (b) => fitBody(b, ['left', 'justify']));
    expect(words(xmlOf(on))).toEqual([
      'MADE-UP TRUST',
      'Sub: Hostel rent',
      'The rent is ₹2,40,000 a month &amp; more.',
    ]);
    expect(xmlOf(on)).toContain('<w:jc w:val="both"/>');
    const plain = fitWord(paper, [null, 'justify']);
    expect(words(xmlOf(plain))).toEqual(words(xmlOf(paper)));
    expect(xmlOf(plain)).toContain('<w:pgMar w:left="720"/>');
  });
});

describe('alignment by the office’s rules', () => {
  it('sets the date right, a heading in the middle, the address and greeting left, long text justified', () => {
    expect(
      alignByRules([
        'OFFICE ORDER',
        '',
        '06.12.2026',
        'To,',
        'The Branch Manager',
        'Sub: Renewal of the hostel lease',
        'Dear Sir,',
        'The Trust has agreed to renew the lease of the hostel block for five more years, on the same rent and the same terms as before.',
        'Yours faithfully,',
      ]),
    ).toEqual(['center', null, 'right', 'left', 'left', 'left', 'left', 'justify', 'left']);
  });
});

describe('the AI’s plan', () => {
  it('is used only when it names one of the four for every paragraph', () => {
    expect(readAlignPlan('```json\n{"align":["center",null,"justify"]}\n```', 3)).toEqual([
      'center',
      null,
      'justify',
    ]);
    expect(readAlignPlan('{"align":["center","justify"]}', 3)).toBeNull();
    expect(readAlignPlan('{"align":["middle",null,"left"]}', 3)).toBeNull();
    expect(readAlignPlan('I would centre the title.', 3)).toBeNull();
  });
});
