import { createHash } from 'node:crypto';

/**
 * The vault: where every file of the office lives (law 8). It is the one shared Microsoft 365 account's
 * SharePoint site, with one library for each room. The database never holds a file: it holds what
 * describes it, and the id the vault gave it.
 *
 * Everything the app does to a file goes through this one interface. There are two vaults behind it:
 * the stand-in (`standin.ts`), which keeps files in a local folder while the app is built and tested,
 * and Microsoft's (`graph.ts`, its own batch). The stand-in refuses what Microsoft refuses, so that code
 * proved against it is not surprised later: a file cannot be moved between rooms, only copied.
 */
export const ROOMS = ['inbox', 'working', 'records', 'library', 'legacy', 'confidential'] as const;
export type Room = (typeof ROOMS)[number];

/** One office's vault: one SharePoint site. */
export interface Site {
  orgId: string;
  campusId: string;
}

/** Where a file is: its room, the folder inside it (`SRU/Hostel Block DPR`, or empty), and its name. */
export interface Where {
  room: Room;
  folder: string;
  name: string;
}

export interface VaultVersion {
  versionId: string;
  size: number;
  /** The SHA-256 of the content, in hex. */
  fingerprint: string;
  savedAt: Date;
  /** The Microsoft account that saved this version, as Microsoft names it, when it says. */
  savedBy?: { name: string | null; email: string | null };
}

/** A file as the vault holds it now: where it is, and its newest version. */
export interface VaultFile extends Where, VaultVersion {
  itemId: string;
}

export interface VaultChange {
  itemId: string;
  kind: 'saved' | 'removed';
  /** The file as it is now. Absent when it was removed. */
  file?: VaultFile;
}

export type VaultErrorCode = 'NOT_FOUND' | 'NAME_TAKEN' | 'CROSS_ROOM' | 'BAD_NAME' | 'AWAY';

/** What a vault says when it cannot do what was asked. A route turns it into a sentence for a person. */
export class VaultError extends Error {
  constructor(
    readonly code: VaultErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'VaultError';
  }
}

export interface Vault {
  /** Puts a new file in a room. A name that is taken in that folder is refused. */
  put(where: Where, bytes: Buffer, at: Date): Promise<VaultFile>;
  /** Saves new content over a file: a new version of the same item. */
  /** `by`: only the stand-in keeps it, to play a save made in Word under a Microsoft account. */
  save(
    itemId: string,
    bytes: Buffer,
    at: Date,
    by?: { name: string | null; email: string | null },
  ): Promise<VaultFile>;
  /** The content of a file: its newest version, or the one named. */
  read(itemId: string, versionId?: string): Promise<Buffer>;
  stat(itemId: string): Promise<VaultFile | undefined>;
  find(where: Where): Promise<VaultFile | undefined>;
  /** Every version of a file, oldest first. */
  versions(itemId: string): Promise<VaultVersion[]>;
  /** Copies a file to another place, in any room: its newest version only, or with its whole history. */
  copy(itemId: string, to: Where, options: { withHistory: boolean }, at: Date): Promise<VaultFile>;
  /** Renames a file or moves it to another folder of the same room. Between rooms it is refused. */
  rename(itemId: string, to: { folder: string; name: string }): Promise<VaultFile>;
  remove(itemId: string): Promise<void>;
  /** What was saved or removed in a room since a cursor, in order, and the cursor to ask from next time. */
  changes(room: Room, cursor: string | null): Promise<{ changes: VaultChange[]; cursor: string }>;
  /** An address that opens the file in Word or Excel, if this vault has one. */
  editLink(itemId: string): Promise<string | null>;
  /**
   * How much of the vault's space is used, if it says (Batch 37: OneDrive's 1 TB, with every version
   * the app saves counted in it). The stand-in has no limit and says nothing.
   */
  space?(): Promise<{ usedBytes: number; totalBytes: number } | null>;
  /**
   * The files of this office whose name or words Microsoft's own search finds (Batch 37): for files the
   * server has not read yet, while 300 GB comes in. Ids only, at most 50. The stand-in has no search.
   */
  search?(words: string): Promise<string[]>;
}

export interface Vaults {
  of(site: Site): Vault;
}

/** The fingerprint of a file: the SHA-256 of its content. Two files are the same file when it matches. */
export const fingerprintOf = (bytes: Buffer): string =>
  createHash('sha256').update(bytes).digest('hex');

const RESERVED = /^(con|prn|aux|nul|com[0-9]|lpt[0-9]|desktop\.ini|\.lock)$/i;

/**
 * A name SharePoint accepts for a file or a folder, made from what a person typed: none of the letters it
 * refuses (" * : < > ? / \ |), no space or dot at either end, and not one of the names it keeps for itself.
 */
export function safeName(typed: string, most = 120): string {
  const cleaned = [...typed]
    // A letter the keyboard cannot type (a tab, a line end, a bell) becomes a space.
    .map((letter) => (letter.charCodeAt(0) < 32 || letter.charCodeAt(0) === 127 ? ' ' : letter))
    .join('')
    .replace(/["*:<>?/\\|]/g, '-')
    // Two refused letters side by side leave one dash, not a row of them.
    .replace(/-(\s*-)+/g, '-')
    .replace(/\s+/g, ' ')
    .replace(/^[\s.~$-]+|[\s.-]+$/g, '')
    .slice(0, most)
    .replace(/[\s.-]+$/g, '');
  if (cleaned === '' || RESERVED.test(cleaned) || cleaned.toLowerCase().includes('_vti_')) {
    throw new VaultError('BAD_NAME', `"${typed}" cannot be used as a name in the vault.`);
  }
  return cleaned;
}

/** The extension of a file name, in small letters and without its dot. Empty when there is none. */
export function extensionOf(name: string): string {
  const dot = name.lastIndexOf('.');
  if (dot <= 0 || dot === name.length - 1) return '';
  const ext = name.slice(dot + 1).toLowerCase();
  return /^[a-z0-9]{1,8}$/.test(ext) ? ext : '';
}
