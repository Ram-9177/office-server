import { deflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { extractText, makeDocx, MOST_TEXT } from '../../src/text/extract';
import { makeZip, readZip, ZipError } from '../../src/text/zip';

const all = () => true;

describe('the zip reader', () => {
  it('reads back what the writer made, and only the entries asked for', () => {
    const zip = makeZip({
      'a.txt': 'alpha',
      'dir/b.xml': '<b>β</b>',
      'c.bin': Buffer.from([0, 1]),
    });

    const read = readZip(zip, (name) => name !== 'c.bin');

    expect([...read.keys()]).toEqual(['a.txt', 'dir/b.xml']);
    expect(read.get('dir/b.xml')?.toString()).toBe('<b>β</b>');
  });

  it('refuses what is not a zip, a cut one, and a locked one', () => {
    expect(() => readZip(Buffer.from('just some words, long enough to look at'), all)).toThrow(
      ZipError,
    );
    expect(() => readZip(Buffer.alloc(0), all)).toThrow(ZipError);
    const zip = makeZip({ 'a.txt': 'alpha '.repeat(50) });
    const cut = Buffer.concat([zip.subarray(0, 20), zip.subarray(60)]);
    expect(() => readZip(cut, all)).toThrow(ZipError);
    const locked = Buffer.from(zip);
    // The "locked with a password" bit of the one entry, in the list at the end of the file.
    locked.writeUInt16LE(0x0801, locked.lastIndexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02])) + 8);
    expect(() => readZip(locked, all)).toThrow(/password/);
  });

  it('never inflates past its limits: a small file that swells is refused', () => {
    const bomb = makeZip({ 'big.xml': Buffer.alloc(5_000_000, 0x61) });
    expect(bomb.length).toBeLessThan(20_000);

    expect(() => readZip(bomb, all, { entryBytes: 1_000_000, totalBytes: 9_000_000 })).toThrow(
      /too large/,
    );
    // An entry that lies about its size is still stopped while it is being opened.
    const lying = Buffer.from(bomb);
    const line = lying.lastIndexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
    lying.writeUInt32LE(10, line + 24);
    expect(() => readZip(lying, all, { entryBytes: 1_000_000, totalBytes: 9_000_000 })).toThrow(
      ZipError,
    );
    const two = makeZip({
      'a.xml': Buffer.alloc(600_000, 0x61),
      'b.xml': Buffer.alloc(600_000, 0x62),
    });
    expect(() => readZip(two, all, { entryBytes: 1_000_000, totalBytes: 1_000_000 })).toThrow(
      /too large once opened/,
    );
    expect(deflateRawSync(Buffer.alloc(10)).length).toBeGreaterThan(0);
  });
});

describe('the words of a file', () => {
  it('a Word file: its paragraphs, each on a line, with & and < as they were typed', () => {
    const read = extractText(
      makeDocx(['Sanction of the term loan', 'Rate: 9.5% & fees < 1%', '']),
      'docx',
    );

    expect(read).toEqual({
      state: 'read',
      text: 'Sanction of the term loan\nRate: 9.5% & fees < 1%',
    });
  });

  it('a Word file: runs of one paragraph join; tabs are spaces; deleted tracked text is not read', () => {
    const xml =
      '<w:document><w:body><w:p><w:r><w:t>Hostel </w:t></w:r><w:r><w:rPr><w:b/></w:rPr><w:t xml:space="preserve">Block</w:t></w:r><w:r><w:tab/><w:t>DPR</w:t></w:r>' +
      '<w:del><w:r><w:delText>secret old figure</w:delText></w:r></w:del></w:p>' +
      '<w:p><w:r><w:t>Caf&#233; &amp; mess &#x20B9;50</w:t></w:r></w:p></w:body></w:document>';
    const docx = makeZip({
      'word/document.xml': xml,
      'word/footer1.xml': '<w:ftr><w:p><w:r><w:t>Page footer</w:t></w:r></w:p></w:ftr>',
      'word/settings.xml': '<w:t>not the paper</w:t>',
    });

    expect(extractText(docx, 'DOCX').text).toBe('Hostel Block DPR\nCafé & mess ₹50\n\nPage footer');
  });

  it('an Excel file: the names of its sheets and the words of its cells', () => {
    const xlsx = makeZip({
      'xl/workbook.xml':
        '<workbook><sheets><sheet name="Fees &amp; dues" sheetId="1"/><sheet name="2026" sheetId="2"/></sheets></workbook>',
      'xl/sharedStrings.xml':
        '<sst><si><t>Hostel fee</t></si><si><r><t>Mess </t></r><r><t>deposit</t></r></si></sst>',
      'xl/worksheets/sheet1.xml': '<worksheet><c><v>42000</v></c></worksheet>',
    });

    expect(extractText(xlsx, 'xlsx').text).toBe('Fees & dues\n2026\nHostel fee\nMess deposit');
  });

  it('a PowerPoint file: its slides in order, then their notes', () => {
    const slide = (words: string) => `<p:sld><a:p><a:r><a:t>${words}</a:t></a:r></a:p></p:sld>`;
    const pptx = makeZip({
      'ppt/slides/slide10.xml': slide('Tenth'),
      'ppt/slides/slide2.xml': slide('Second'),
      'ppt/slides/slide1.xml': slide('First'),
    });

    expect(extractText(pptx, 'pptx').text).toBe('First\n\nSecond\n\nTenth');
  });

  it('a text file as it is; a file with no reader, an empty one and a broken one each say so', () => {
    expect(extractText(Buffer.from('\uFEFFname,amount\nHostel,42000\n'), 'csv')).toEqual({
      state: 'read',
      text: 'name,amount\nHostel,42000',
    });
    expect(extractText(Buffer.from('%PDF-1.7 ...'), 'pdf')).toEqual({
      state: 'no_reader',
      text: '',
    });
    expect(extractText(Buffer.from('x'), '')).toEqual({ state: 'no_reader', text: '' });
    expect(extractText(makeDocx([]), 'docx')).toEqual({ state: 'empty', text: '' });
    expect(extractText(Buffer.from('plain words saved with a Word name'), 'docx').state).toBe(
      'failed',
    );
    expect(extractText(makeZip({ 'other.xml': '<a/>' }), 'docx').state).toBe('failed');
    expect(extractText(Buffer.from([0x89, 0x50, 0, 0, 1, 2]), 'txt').state).toBe('failed');
  });

  it('a very long paper is cut at the limit, and a very large file is not opened', () => {
    const long = extractText(Buffer.from('word '.repeat(300_000)), 'txt');
    expect(long.state).toBe('read');
    expect(long.text.length).toBeLessThanOrEqual(MOST_TEXT);
    expect(extractText(Buffer.alloc(25_000_001, 0x61), 'txt').state).toBe('too_big');
  });
});
