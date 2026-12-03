import { deflateRawSync, inflateRawSync } from 'node:zlib';

/**
 * A small reader and writer of zip files, enough for Word, Excel and PowerPoint files, which are zips
 * of XML. It is our own so that no library is added for it.
 *
 * Reading is careful, because the file comes from outside: it never inflates more than it was told to
 * (a small file that swells to gigabytes is refused), and anything it does not understand is an error,
 * never a guess. It reads stored and deflated entries; not zip64, not encrypted ones.
 */
export class ZipError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ZipError';
  }
}

export interface ZipLimits {
  /** The most one entry may hold once inflated. */
  entryBytes: number;
  /** The most all the entries read may hold together. */
  totalBytes: number;
}
export const USUAL_LIMITS: ZipLimits = { entryBytes: 30_000_000, totalBytes: 60_000_000 };

const EOCD = 0x06054b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;

interface Entry {
  name: string;
  method: number;
  flags: number;
  packed: number;
  size: number;
  at: number;
}

function entriesOf(zip: Buffer): Entry[] {
  // The end record is in the last 22 bytes, or a little before when the file carries a comment.
  let end = -1;
  for (let i = zip.length - 22; i >= Math.max(0, zip.length - 22 - 65_535); i -= 1) {
    if (zip.readUInt32LE(i) === EOCD) {
      end = i;
      break;
    }
  }
  if (end === -1) throw new ZipError('This is not a zip file.');
  const count = zip.readUInt16LE(end + 10);
  let at = zip.readUInt32LE(end + 16);
  if (count === 0xffff || at === 0xffffffff) throw new ZipError('This zip is too large to read.');

  const found: Entry[] = [];
  for (let i = 0; i < count; i += 1) {
    if (at + 46 > zip.length || zip.readUInt32LE(at) !== CENTRAL) {
      throw new ZipError('The list of files inside this zip is damaged.');
    }
    const nameLength = zip.readUInt16LE(at + 28);
    const extra = zip.readUInt16LE(at + 30);
    const comment = zip.readUInt16LE(at + 32);
    found.push({
      flags: zip.readUInt16LE(at + 8),
      method: zip.readUInt16LE(at + 10),
      packed: zip.readUInt32LE(at + 20),
      size: zip.readUInt32LE(at + 24),
      at: zip.readUInt32LE(at + 42),
      name: zip.toString('utf8', at + 46, at + 46 + nameLength),
    });
    at += 46 + nameLength + extra + comment;
  }
  return found;
}

/**
 * Reads the entries of a zip whose names pass `wanted`. Gives each name with its content.
 * It stops, with an error, the moment the limits would be passed.
 */
export function readZip(
  zip: Buffer,
  wanted: (name: string) => boolean,
  limits: ZipLimits = USUAL_LIMITS,
): Map<string, Buffer> {
  const read = new Map<string, Buffer>();
  let total = 0;
  for (const entry of entriesOf(zip)) {
    if (!wanted(entry.name)) continue;
    if ((entry.flags & 1) === 1) throw new ZipError('This file is locked with a password.');
    if (entry.size > limits.entryBytes) throw new ZipError('A part of this file is too large.');
    if (entry.at + 30 > zip.length || zip.readUInt32LE(entry.at) !== LOCAL) {
      throw new ZipError('A part of this zip is damaged.');
    }
    const start = entry.at + 30 + zip.readUInt16LE(entry.at + 26) + zip.readUInt16LE(entry.at + 28);
    const packed = zip.subarray(start, start + entry.packed);
    if (packed.length !== entry.packed) throw new ZipError('A part of this zip is cut short.');

    let content: Buffer;
    if (entry.method === 0) content = Buffer.from(packed);
    else if (entry.method === 8) {
      try {
        // Never more than the limit, whatever size the zip claims for the entry.
        content = inflateRawSync(packed, { maxOutputLength: limits.entryBytes });
      } catch {
        throw new ZipError('A part of this zip could not be opened, or is too large.');
      }
    } else throw new ZipError('This zip is packed in a way this reader does not know.');

    total += content.length;
    if (total > limits.totalBytes) throw new ZipError('This file is too large once opened.');
    read.set(entry.name, content);
  }
  return read;
}

const CRC = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();
function crc32(bytes: Buffer): number {
  let c = 0xffffffff;
  for (const byte of bytes) c = (CRC[(c ^ byte) & 0xff] ?? 0) ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** Makes a zip of the files given: for the test bench, which saves files as Word would. */
export function makeZip(files: Readonly<Record<string, string | Buffer>>): Buffer {
  const parts: Buffer[] = [];
  const central: Buffer[] = [];
  let at = 0;
  for (const [name, given] of Object.entries(files)) {
    const content = typeof given === 'string' ? Buffer.from(given, 'utf8') : given;
    const packed = deflateRawSync(content);
    const title = Buffer.from(name, 'utf8');
    const head = Buffer.alloc(30);
    head.writeUInt32LE(LOCAL, 0);
    head.writeUInt16LE(20, 4);
    head.writeUInt16LE(0x0800, 6);
    head.writeUInt16LE(8, 8);
    head.writeUInt32LE(crc32(content), 14);
    head.writeUInt32LE(packed.length, 18);
    head.writeUInt32LE(content.length, 22);
    head.writeUInt16LE(title.length, 26);
    parts.push(head, title, packed);

    const line = Buffer.alloc(46);
    line.writeUInt32LE(CENTRAL, 0);
    line.writeUInt16LE(20, 4);
    line.writeUInt16LE(20, 6);
    line.writeUInt16LE(0x0800, 8);
    line.writeUInt16LE(8, 10);
    line.writeUInt32LE(crc32(content), 16);
    line.writeUInt32LE(packed.length, 20);
    line.writeUInt32LE(content.length, 24);
    line.writeUInt16LE(title.length, 28);
    line.writeUInt32LE(at, 42);
    central.push(line, title);
    at += 30 + title.length + packed.length;
  }
  const list = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(EOCD, 0);
  end.writeUInt16LE(Object.keys(files).length, 8);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(list.length, 12);
  end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, list, end]);
}
