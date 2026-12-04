import * as jpeg from 'jpeg-js';
import { PDFDict, PDFDocument, PDFName } from 'pdf-lib';
import { PNG } from 'pngjs';
import { describe, expect, it } from 'vitest';
import { extractPrintCode, newPrintCode, PRINT_CODE } from '../../src/paper/code';
import { buildPrintablePdf } from '../../src/paper/pdf';
import { generateQrPng, generateQrSvg, readQrFromBytes } from '../../src/paper/qr';

describe('print codes and QR helpers', () => {
  it('makes an opaque random print code that holds only an id', () => {
    const a = newPrintCode();
    const b = newPrintCode();

    expect(a).toMatch(PRINT_CODE);
    expect(b).toMatch(PRINT_CODE);
    expect(a).not.toBe(b);
    expect(extractPrintCode(a)).toBe(a);
    expect(extractPrintCode(`https://office.example/p/${a}`)).toBe(a);
    expect(extractPrintCode(`/p/${a}?from=scan`)).toBe(a);
    expect(extractPrintCode('short')).toBeNull();
    expect(extractPrintCode('Rev 1 Final')).toBeNull();
  });

  it('generates and reads back a QR code from PNG and JPEG images', async () => {
    const code = newPrintCode();
    const pngBytes = await generateQrPng(code);
    expect(await readQrFromBytes(pngBytes, 'png')).toBe(code);

    const png = PNG.sync.read(pngBytes);
    const jpgBytes = jpeg.encode({ data: png.data, width: png.width, height: png.height }, 95).data;
    expect(await readQrFromBytes(jpgBytes, 'jpg')).toBe(code);
  });

  it('builds an SVG QR code for authenticator setup', async () => {
    const svg = await generateQrSvg('otpauth://totp/Office:babu?secret=ABCDEF');
    expect(svg).toContain('<svg');
    expect(svg).toContain('</svg>');
  });

  it('stamps every page of an existing PDF with a QR code and reads the code back', async () => {
    const src = await PDFDocument.create();
    src.addPage().drawText('Page one of the letter');
    src.addPage().drawText('Page two of the letter');
    const sourceBytes = Buffer.from(await src.save());

    const code = newPrintCode();
    const built = await buildPrintablePdf({
      sourceBytes,
      ext: 'pdf',
      title: 'Loan request letter to bank',
      party: 'State Bank',
      refNo: 'OUT/2026-27/0147',
      day: '4 Dec 2026',
      qrPayload: code,
    });

    expect(built.pageCount).toBe(2);
    expect(await readQrFromBytes(built.bytes, 'pdf')).toBe(code);

    const parsed = await PDFDocument.load(built.bytes);
    for (const p of parsed.getPages()) {
      const resources = p.node.Resources();
      const xObj = resources?.lookup(PDFName.of('XObject'));
      expect(xObj instanceof PDFDict ? xObj.keys().length : 0).toBeGreaterThanOrEqual(1);
    }

    const rawText = built.bytes.toString('latin1');
    expect(rawText).not.toContain('Final');
    expect(rawText).not.toContain('Rev');
  });

  it('turns text and Word bodies (even with non-Latin characters) into a multi-page printable PDF', async () => {
    const longBody = Array.from(
      { length: 80 },
      (_, i) => `Paragraph ${i + 1}: Loan note — ₹500`,
    ).join('\n');
    const code = newPrintCode();
    const built = await buildPrintablePdf({
      sourceBytes: Buffer.from(longBody),
      ext: 'txt',
      title: 'Loan note — Hostel',
      party: 'The Bank',
      refNo: null,
      day: '4 Dec 2026',
      qrPayload: code,
      bodyText: longBody,
    });

    expect(built.pageCount).toBeGreaterThan(1);
    expect(await readQrFromBytes(built.bytes, 'pdf')).toBe(code);
  });
});
