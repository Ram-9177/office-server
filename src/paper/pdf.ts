import {
  PDFDocument,
  rgb,
  StandardFonts,
  type PDFFont,
  type PDFImage,
  type PDFPage,
} from 'pdf-lib';
import { generateQrPng } from './qr';

const A4_WIDTH = 595.28;
const A4_HEIGHT = 841.89;
const MARGIN = 48;
const FOOTER_HEIGHT = 84;
const QR_SIZE = 54;

/** Replaces characters outside Latin-1/WinAnsi so standard PDF fonts never fail on Unicode text. */
function winAnsiSafe(text: string): string {
  return [...text]
    .map((ch) => {
      const cp = ch.codePointAt(0) ?? 32;
      if (cp === 0x2018 || cp === 0x2019) return "'";
      if (cp === 0x201c || cp === 0x201d) return '"';
      if (cp === 0x2013 || cp === 0x2014) return '-';
      if (cp === 0x2026) return '...';
      if (cp >= 32 && cp <= 255 && cp !== 127) return ch;
      return ch === '\n' || ch === '\t' ? ch : ' ';
    })
    .join('');
}

/** Wraps text into lines fitting within `maxWidth` for the given PDF font and size. */
function wrapLines(text: string, font: PDFFont, fontSize: number, maxWidth: number): string[] {
  const out: string[] = [];
  for (const rawParagraph of text.split(/\r?\n/)) {
    const paragraph = winAnsiSafe(rawParagraph).trim();
    if (paragraph === '') {
      out.push('');
      continue;
    }
    const words = paragraph.split(/\s+/);
    let line = '';
    for (const word of words) {
      const candidate = line === '' ? word : `${line} ${word}`;
      if (font.widthOfTextAtSize(candidate, fontSize) <= maxWidth) {
        line = candidate;
      } else {
        if (line !== '') out.push(line);
        line = word;
      }
    }
    if (line !== '') out.push(line);
  }
  return out;
}

/**
 * Stamps the footer and QR code onto one page.
 * Law 7: never prints a revision number or the word Final.
 */
function stampPageFooter(
  page: PDFPage,
  qrImage: PDFImage,
  font: PDFFont,
  details: { refNo: string | null; day: string; pageNumber: number; totalPages: number },
): void {
  const { width } = page.getSize();
  const qrX = width - MARGIN - QR_SIZE;
  const qrY = 20;

  page.drawImage(qrImage, { x: qrX, y: qrY, width: QR_SIZE, height: QR_SIZE });

  const parts: string[] = [];
  if (details.refNo !== null && details.refNo.trim() !== '') {
    parts.push(`Ref: ${winAnsiSafe(details.refNo.trim())}`);
  }
  parts.push(winAnsiSafe(details.day));
  const leftLine = parts.join('   ·   ');
  const pageLine = `Page ${details.pageNumber} of ${details.totalPages}`;

  page.drawLine({
    start: { x: MARGIN, y: FOOTER_HEIGHT - 6 },
    end: { x: width - MARGIN, y: FOOTER_HEIGHT - 6 },
    thickness: 0.5,
    color: rgb(0.75, 0.75, 0.75),
  });
  page.drawText(leftLine, {
    x: MARGIN,
    y: 44,
    size: 9,
    font,
    color: rgb(0.25, 0.25, 0.25),
  });
  page.drawText(pageLine, {
    x: MARGIN,
    y: 28,
    size: 9,
    font,
    color: rgb(0.4, 0.4, 0.4),
  });
}

export interface PrintableInput {
  sourceBytes: Buffer;
  ext: string;
  title: string;
  party: string | null;
  refNo: string | null;
  day: string;
  /** The payload encoded inside the QR code: holds only the opaque print code. */
  qrPayload: string;
  /** Extracted body text for Word/text papers when the source is not already a PDF or image. */
  bodyText?: string;
}

/**
 * Builds a printable PDF for a stamped copy, with a QR code (holding only an opaque id),
 * reference number, date and page number on every page. Never includes a revision number or Final.
 */
export async function buildPrintablePdf(
  input: PrintableInput,
): Promise<{ bytes: Buffer; pageCount: number }> {
  const kind = input.ext.toLowerCase();
  const qrPng = await generateQrPng(input.qrPayload);

  let doc: PDFDocument;
  if (kind === 'pdf') {
    doc = await PDFDocument.load(input.sourceBytes, { updateMetadata: false });
    if (doc.getPageCount() === 0) doc.addPage([A4_WIDTH, A4_HEIGHT]);
  } else {
    doc = await PDFDocument.create({ updateMetadata: false });
    const fontRegular = await doc.embedFont(StandardFonts.Helvetica);
    const fontBold = await doc.embedFont(StandardFonts.HelveticaBold);

    if (kind === 'png' || kind === 'jpg' || kind === 'jpeg') {
      const page = doc.addPage([A4_WIDTH, A4_HEIGHT]);
      const embedded =
        kind === 'png'
          ? await doc.embedPng(input.sourceBytes)
          : await doc.embedJpg(input.sourceBytes);
      const maxW = A4_WIDTH - MARGIN * 2;
      const maxH = A4_HEIGHT - MARGIN - FOOTER_HEIGHT - 16;
      const scale = Math.min(maxW / embedded.width, maxH / embedded.height, 1);
      const drawW = embedded.width * scale;
      const drawH = embedded.height * scale;
      page.drawImage(embedded, {
        x: MARGIN + (maxW - drawW) / 2,
        y: FOOTER_HEIGHT + 12 + (maxH - drawH) / 2,
        width: drawW,
        height: drawH,
      });
    } else {
      const contentWidth = A4_WIDTH - MARGIN * 2;
      let page = doc.addPage([A4_WIDTH, A4_HEIGHT]);
      let y = A4_HEIGHT - MARGIN;

      for (const titleLine of wrapLines(input.title, fontBold, 16, contentWidth)) {
        page.drawText(titleLine, {
          x: MARGIN,
          y,
          size: 16,
          font: fontBold,
          color: rgb(0.1, 0.1, 0.1),
        });
        y -= 22;
      }
      if (input.party !== null && input.party.trim() !== '') {
        page.drawText(winAnsiSafe(`To / Party: ${input.party.trim()}`), {
          x: MARGIN,
          y,
          size: 10,
          font: fontRegular,
          color: rgb(0.3, 0.3, 0.3),
        });
        y -= 16;
      }
      y -= 10;

      const body =
        input.bodyText !== undefined && input.bodyText.trim() !== ''
          ? input.bodyText
          : 'Printed from the office file for signature.';
      const lines = wrapLines(body, fontRegular, 11, contentWidth);
      for (const line of lines) {
        if (y < FOOTER_HEIGHT + 18) {
          page = doc.addPage([A4_WIDTH, A4_HEIGHT]);
          y = A4_HEIGHT - MARGIN;
        }
        if (line !== '') {
          page.drawText(line, {
            x: MARGIN,
            y,
            size: 11,
            font: fontRegular,
            color: rgb(0.12, 0.12, 0.12),
          });
        }
        y -= 16;
      }
    }
  }

  const qrImage = await doc.embedPng(qrPng);
  const footerFont = await doc.embedFont(StandardFonts.Helvetica);
  const pages = doc.getPages();
  for (let i = 0; i < pages.length; i += 1) {
    const page = pages[i];
    if (page === undefined) continue;
    stampPageFooter(page, qrImage, footerFont, {
      refNo: input.refNo,
      day: input.day,
      pageNumber: i + 1,
      totalPages: pages.length,
    });
  }

  const saved = await doc.save();
  return { bytes: Buffer.from(saved), pageCount: pages.length };
}
