import { inflateSync } from 'node:zlib';
import * as jpeg from 'jpeg-js';
import jsQR from 'jsqr';
import { PDFDocument, PDFName, PDFNumber, PDFRawStream } from 'pdf-lib';
import { PNG } from 'pngjs';
import QRCode from 'qrcode';
import { extractPrintCode } from './code';

const QR_READABLE_EXTS = new Set(['png', 'jpg', 'jpeg', 'pdf']);

/** Makes a crisp PNG QR image holding only the given text. */
export function generateQrPng(payload: string): Promise<Buffer> {
  return QRCode.toBuffer(payload, {
    type: 'png',
    errorCorrectionLevel: 'M',
    margin: 2,
    width: 180,
    color: { dark: '#000000', light: '#ffffff' },
  });
}

/** Makes a clean SVG QR image holding only the given text (for screens such as authenticator setup). */
export function generateQrSvg(payload: string): Promise<string> {
  return QRCode.toString(payload, {
    type: 'svg',
    errorCorrectionLevel: 'M',
    margin: 2,
    color: { dark: '#000000', light: '#ffffff' },
  });
}

function scanRgba(data: Uint8ClampedArray, width: number, height: number): string | null {
  if (width <= 0 || height <= 0 || data.length < width * height * 4) return null;
  const found = jsQR(data, width, height, { inversionAttempts: 'attemptBoth' });
  if (found === null) return null;
  return extractPrintCode(found.data);
}

function toRgba(raw: Uint8Array, width: number, height: number): Uint8ClampedArray | null {
  const pixels = width * height;
  if (pixels <= 0) return null;
  if (raw.length === pixels * 4) {
    return new Uint8ClampedArray(raw);
  }
  if (raw.length === pixels * 3) {
    const out = new Uint8ClampedArray(pixels * 4);
    for (let i = 0, j = 0; i < pixels; i += 1, j += 3) {
      const k = i * 4;
      out[k] = raw[j] ?? 0;
      out[k + 1] = raw[j + 1] ?? 0;
      out[k + 2] = raw[j + 2] ?? 0;
      out[k + 3] = 255;
    }
    return out;
  }
  if (raw.length === pixels) {
    const out = new Uint8ClampedArray(pixels * 4);
    for (let i = 0; i < pixels; i += 1) {
      const g = raw[i] ?? 0;
      const k = i * 4;
      out[k] = g;
      out[k + 1] = g;
      out[k + 2] = g;
      out[k + 3] = 255;
    }
    return out;
  }
  return null;
}

function readFromPng(bytes: Buffer): string | null {
  const png = PNG.sync.read(bytes);
  return scanRgba(new Uint8ClampedArray(png.data), png.width, png.height);
}

function readFromJpeg(bytes: Buffer): string | null {
  const decoded = jpeg.decode(bytes, { useTArray: true, formatAsRGBA: true });
  return scanRgba(new Uint8ClampedArray(decoded.data), decoded.width, decoded.height);
}

async function readFromPdf(bytes: Buffer): Promise<string | null> {
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFRawStream)) continue;
    const subtype = obj.dict.lookup(PDFName.of('Subtype'));
    if (subtype !== PDFName.of('Image')) continue;

    const widthObj = obj.dict.lookup(PDFName.of('Width'));
    const heightObj = obj.dict.lookup(PDFName.of('Height'));
    if (!(widthObj instanceof PDFNumber) || !(heightObj instanceof PDFNumber)) continue;
    const width = widthObj.asNumber();
    const height = heightObj.asNumber();
    if (width < 20 || height < 20 || width > 10_000 || height > 10_000) continue;

    const filter = obj.dict.lookup(PDFName.of('Filter'));
    const filterName = filter instanceof PDFName ? filter.asString() : undefined;
    try {
      if (filterName === '/DCTDecode') {
        const code = readFromJpeg(Buffer.from(obj.contents));
        if (code !== null) return code;
        continue;
      }
      const raw =
        filterName === '/FlateDecode'
          ? new Uint8Array(inflateSync(obj.contents, { maxOutputLength: 40_000_000 }))
          : filterName === undefined
            ? obj.contents
            : undefined;
      if (raw === undefined) continue;
      const rgba = toRgba(raw, width, height);
      if (rgba === null) continue;
      const code = scanRgba(rgba, width, height);
      if (code !== null) return code;
    } catch {
      // Ignore individual unreadable image streams inside a PDF.
    }
  }
  return null;
}

/**
 * Tries to read a print QR code from an uploaded scan (PNG, JPEG or PDF).
 * Returns the opaque code when found, or null if none is readable. Never throws.
 */
export async function readQrFromBytes(bytes: Buffer, ext: string): Promise<string | null> {
  const kind = ext.toLowerCase();
  if (!QR_READABLE_EXTS.has(kind)) return null;
  try {
    if (kind === 'png') return readFromPng(bytes);
    if (kind === 'jpg' || kind === 'jpeg') return readFromJpeg(bytes);
    return await readFromPdf(bytes);
  } catch {
    return null;
  }
}
