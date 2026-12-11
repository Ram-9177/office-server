/**
 * Pictures and signatures in the office's editor (Batch 34, part 3). A picture travels inside the
 * paper as a data address (`data:image/png;base64,…`) and is checked here by what its bytes ARE, not
 * by what it says it is: only a real PNG or JPEG, at most 5 MB, with a sensible size in pixels.
 * Anything else (SVG, which can carry script, GIF, WebP, a file renamed to .png) is refused.
 */

export const PICTURE_LIMITS = {
  /** One picture, as bytes. */
  bytes: 5 * 1024 * 1024,
  /** All the pictures of one paper together. */
  totalBytes: 20 * 1024 * 1024,
  /** Pictures in one paper. */
  count: 20,
  /** Pixels on either side. */
  side: 12_000,
  /** How wide a picture may be shown on the page, in screen pixels (a page is about 640 wide). */
  minWidth: 24,
  maxWidth: 640,
} as const;

export type PictureKind = 'png' | 'jpg';
export interface Picture {
  kind: PictureKind;
  bytes: Buffer;
  width: number;
  height: number;
}

export class PictureRefused extends Error {}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** Width and height of a PNG, from its first block (IHDR), which must come first. */
function pngSize(bytes: Buffer): { width: number; height: number } | null {
  if (bytes.length < 33 || !bytes.subarray(0, 8).equals(PNG_SIGNATURE)) return null;
  if (bytes.toString('latin1', 12, 16) !== 'IHDR') return null;
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

/** Width and height of a JPEG, from its frame header (any SOF marker except DHT, JPG and DAC). */
function jpegSize(bytes: Buffer): { width: number; height: number } | null {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  let at = 2;
  while (at + 9 < bytes.length) {
    if (bytes[at] !== 0xff) return null;
    const marker = bytes[at + 1]!;
    if (marker === 0xff) {
      at += 1;
      continue;
    }
    const length = bytes.readUInt16BE(at + 2);
    if (length < 2) return null;
    const frame = marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker);
    if (frame) return { height: bytes.readUInt16BE(at + 5), width: bytes.readUInt16BE(at + 7) };
    at += 2 + length;
  }
  return null;
}

/** The kind and size of a picture's bytes, or null when they are not a PNG or a JPEG. */
export function pictureOf(bytes: Buffer): Picture | null {
  const png = pngSize(bytes);
  if (png !== null) return { kind: 'png', bytes, ...png };
  const jpg = jpegSize(bytes);
  if (jpg !== null) return { kind: 'jpg', bytes, ...jpg };
  return null;
}

const DATA = /^data:image\/(png|jpeg);base64,([A-Za-z0-9+/]+={0,2})$/;

/** A picture's data address as its checked bytes. Throws PictureRefused with a sentence for a person. */
export function readPicture(address: string): Picture {
  const match = DATA.exec(address);
  if (match === null) throw new PictureRefused('A picture must be a PNG or a JPEG.');
  // A base64 text 4/3 the size of its bytes: refuse a too-big one before decoding it.
  if ((match[2]!.length * 3) / 4 > PICTURE_LIMITS.bytes + 3)
    throw new PictureRefused('A picture can be at most 5 MB. Make it smaller and add it again.');
  const picture = pictureOf(Buffer.from(match[2]!, 'base64'));
  if (picture === null) throw new PictureRefused('This file is not really a PNG or a JPEG.');
  if ((picture.kind === 'png') !== (match[1] === 'png'))
    throw new PictureRefused('This file is not really the kind of picture it says it is.');
  if (picture.bytes.length > PICTURE_LIMITS.bytes)
    throw new PictureRefused('A picture can be at most 5 MB. Make it smaller and add it again.');
  if (
    picture.width < 1 ||
    picture.height < 1 ||
    picture.width > PICTURE_LIMITS.side ||
    picture.height > PICTURE_LIMITS.side
  )
    throw new PictureRefused(
      'This picture is too large in pixels. Make it smaller and add it again.',
    );
  return picture;
}

/** A checked picture as its data address. */
export const addressOf = (picture: Picture) =>
  `data:image/${picture.kind === 'png' ? 'png' : 'jpeg'};base64,${picture.bytes.toString('base64')}`;
