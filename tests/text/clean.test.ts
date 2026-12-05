import { PDFDocument } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import {
  acceptAllWordChanges,
  cleanFile,
  cleanOfficeFile,
  openWordChanges,
} from '../../src/text/clean';
import { extractText } from '../../src/text/extract';
import { readWordTrackedChanges } from '../../src/text/diff';
import { makeZip, readZip } from '../../src/text/zip';

/** Batch 17, law 7: nothing that leaves the office carries a tracked change, a comment or a name. */
const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const document = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document ${W}><w:body>
<w:p><w:r><w:t>Rent is </w:t></w:r><w:del w:id="1" w:author="Babu" w:date="2026-12-05T10:00:00Z"><w:r><w:delText>2,20,000</w:delText></w:r></w:del><w:ins w:id="2" w:author="Anand" w:date="2026-12-05T11:00:00Z"><w:r><w:t>2,40,000</w:t></w:r></w:ins><w:r><w:t> a month.</w:t></w:r></w:p>
<w:p><w:commentRangeStart w:id="0"/><w:r><w:rPr><w:b/><w:rPrChange w:id="3" w:author="Anand"><w:rPr/></w:rPrChange></w:rPr><w:t>Repairs shared.</w:t></w:r><w:commentRangeEnd w:id="0"/><w:r><w:commentReference w:id="0"/></w:r></w:p>
</w:body></w:document>`;
const files = {
  '[Content_Types].xml':
    '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>',
  'word/document.xml': document,
  'word/comments.xml': `<?xml version="1.0"?><w:comments ${W}><w:comment w:id="0" w:author="Anand"><w:p><w:r><w:t>Check with Accounts before sending</w:t></w:r></w:p></w:comment></w:comments>`,
  'docProps/core.xml':
    '<?xml version="1.0"?><cp:coreProperties xmlns:cp="c" xmlns:dc="d"><dc:creator>Babu (made-up)</dc:creator><cp:lastModifiedBy>Anand</cp:lastModifiedBy><dc:description>internal note</dc:description><cp:revision>7</cp:revision><dcterms:created xmlns:dcterms="t">2026-12-01T00:00:00Z</dcterms:created></cp:coreProperties>',
  'docProps/app.xml':
    '<?xml version="1.0"?><Properties><Company>Made-up Trust</Company><Pages>1</Pages></Properties>',
};

describe('a clean copy of a Word file', () => {
  const clean = cleanOfficeFile(makeZip(files));
  const parts = readZip(clean, () => true);
  const text = (name: string) => parts.get(name)?.toString('utf8') ?? '';

  it('leaves out every suggestion nobody accepted: the paper as it stood before them (Sri, 5 Dec)', () => {
    expect(text('word/document.xml')).not.toMatch(/w:del|w:ins|delText|rPrChange|2,40,000/);
    expect(readWordTrackedChanges(clean).totalChanges).toBe(0);
    expect(extractText(clean, 'docx').text).toContain('Rent is 2,20,000 a month.');
    expect(extractText(clean, 'docx').text).toContain('Repairs shared.');
  });

  it('counts the suggestions still open; once accepted, they go out', () => {
    expect(openWordChanges(document)).toBe(2);
    const accepted = acceptAllWordChanges(makeZip(files));
    expect(readWordTrackedChanges(accepted).totalChanges).toBe(0);
    expect(extractText(cleanOfficeFile(accepted), 'docx').text).toContain(
      'Rent is 2,40,000 a month.',
    );
  });

  it('removes comments, their marks and every name, note and revision count', () => {
    expect(text('word/document.xml')).not.toMatch(/comment/i);
    expect(text('word/comments.xml')).not.toContain('Accounts');
    expect(text('docProps/core.xml')).not.toMatch(/Babu|Anand|internal note|revision/);
    expect(text('docProps/core.xml')).toContain('dcterms:created');
    expect(text('docProps/app.xml')).not.toContain('Made-up Trust');
  });
});

describe('a clean copy of a PDF', () => {
  it('has no author, creator, producer or title', async () => {
    const doc = await PDFDocument.create();
    doc.addPage();
    doc.setAuthor('Babu (made-up)');
    doc.setTitle('Internal draft v3');
    doc.setCreator('Word');
    const clean = await cleanFile(Buffer.from(await doc.save()), 'pdf');
    const again = await PDFDocument.load(clean, { updateMetadata: false });
    expect(again.getAuthor() ?? '').toBe('');
    expect(again.getTitle() ?? '').toBe('');
    expect(clean.toString('latin1')).not.toMatch(/Babu|Internal draft/);
  });
});

describe('other files', () => {
  it('are passed on as they are', async () => {
    const txt = Buffer.from('plain words');
    expect(await cleanFile(txt, 'txt')).toBe(txt);
  });
});

describe('a print made from the real paper', () => {
  it('turns a Word file into a PDF with the program this machine has, or says it cannot', async () => {
    const { findTextTools, useTextTools } = await import('../../src/text/tools');
    const { makeDocx } = await import('../../src/text/extract');
    const { pdfOfFile } = await import('../../src/text/clean');
    const tools = await findTextTools([]);
    useTextTools(tools);
    const pdf = await pdfOfFile(
      makeDocx(['Renewal of the hostel block lease', 'Rent is 2,40,000 a month.']),
      'docx',
    );
    if (tools.soffice === undefined) expect(pdf).toBeNull();
    else expect(pdf?.subarray(0, 4).toString('latin1')).toBe('%PDF');
    useTextTools({ languages: [] });
  }, 120_000);
});
