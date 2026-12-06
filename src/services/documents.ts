import { OFFICE_CATALOGUE } from '../access';
import type { Knex } from 'knex';
import type { Permission, Place } from '../access';
import { Refusal } from '../http/errors';
import { safeName, type Room, type Vault, type Where } from '../vault';
import { placeOfBusiness, type BusinessRow } from './businesses';
import { DOC_TYPES, type DocType } from './kinds';
import type { MatterRow } from './matters';

/** The rooms a paper can be filed in. The Inbox is not one: what waits there is not a paper yet. */
export const FILING_ROOMS = ['working', 'records', 'library', 'confidential'] as const;
export type FilingRoom = (typeof FILING_ROOMS)[number];
export type DocumentRoom = FilingRoom | 'legacy';
export type DocumentStatus = 'draft' | 'final' | 'record' | 'reference' | 'legacy';

export interface DocumentRow {
  id: string;
  org_id: string;
  campus_id: string;
  business_id: string;
  matter_id: string;
  room: DocumentRoom;
  title: string;
  ext: string;
  doc_type: DocType;
  status: DocumentStatus;
  current_revision: string | null;
  party: string | null;
  doc_date: Date | string | null;
  ref_no: string | null;
  summary: string | null;
  origin: 'upload' | 'sync' | 'scan' | 'mail' | 'ai' | 'legacy' | 'new';
  checked: boolean;
  checked_by: string | null;
  checked_at: Date | null;
  vault_item_id: string;
  fingerprint: string;
  size: string;
  created_by: string;
  created_at: Date;
  updated_at: Date;
  removed_at: Date | null;
  removed_by: string | null;
}

export interface VersionRow {
  id: string;
  document_id: string;
  n: number;
  vault_version_id: string;
  fingerprint: string;
  size: string;
  saved_at: Date;
  saved_by: string | null;
  note: string | null;
  how: VersionHow | null;
  saved_role: string | null;
  saved_assignment_id: string | null;
  word_account: string | null;
}

/** How a version came: dropped into the Inbox, saved in the app, saved in Word, changed in the preview, or with the AI. */
export type VersionHow = 'inbox' | 'app' | 'word' | 'preview' | 'ai';

/** Who saved a version beyond the person: the role they worked as, and the Microsoft account Word used. */
export interface SavedAs {
  how?: VersionHow;
  role?: string | null;
  assignmentId?: string | null;
  wordAccount?: string | null;
}

export const documents = (tx: Knex.Transaction) => tx.withSchema('office').table('documents');
export const versions = (tx: Knex.Transaction) => tx.withSchema('office').table('versions');

/**
 * A day with no time, as year-month-day. The database driver hands a `date` column back as a moment at
 * the start of that day on this machine, so the day is read back with this machine's calendar.
 */
export function dayOnly(value: Date | string | null): string | null {
  if (value === null) return null;
  if (typeof value === 'string') return value.slice(0, 10);
  const two = (n: number) => String(n).padStart(2, '0');
  return `${value.getFullYear()}-${two(value.getMonth() + 1)}-${two(value.getDate())}`;
}

export const noSuchDocument = () => new Refusal(404, 'NOT_FOUND', 'There is no such paper.');

/** What a paper starts as, by the room it is filed in. Working is pencil; the others are as they came. */
export const statusIn = (room: DocumentRoom): DocumentStatus =>
  room === 'working'
    ? 'draft'
    : room === 'library'
      ? 'reference'
      : room === 'legacy'
        ? 'legacy'
        : 'record';

/** The folder of a Matter inside a room of the vault: the Business's short code, then the Matter. */
export const folderOf = (business: Pick<BusinessRow, 'code'>, matter: Pick<MatterRow, 'title'>) =>
  `${business.code}/${safeName(matter.title)}`;

/** The name of a paper's file in the vault: its title, and the kind of file it is. */
export const fileNameOf = (title: string, ext: string): string =>
  ext === '' ? safeName(title) : `${safeName(title)}.${ext}`;

export const whereOf = (
  room: Room,
  business: Pick<BusinessRow, 'code'>,
  matter: Pick<MatterRow, 'title'>,
  title: string,
  ext: string,
): Where => ({ room, folder: folderOf(business, matter), name: fileNameOf(title, ext) });

const OPEN_CONFIDENTIAL: Permission = 'office.confidential.open';

/**
 * May the person see this paper, given that they may see papers in its Business? The Confidential room
 * opens only for the people named for it (the plan, "Who can see what").
 */
export function maySee(
  access: { may: (permission: Permission, place: Place) => boolean },
  row: Pick<DocumentRow, 'room'>,
  business: Pick<BusinessRow, 'id' | 'campus_id' | 'limited'>,
): boolean {
  return row.room !== 'confidential' || access.may(OPEN_CONFIDENTIAL, placeOfBusiness(business));
}

/** A paper by its id, as long as it has not been thrown away. */
export async function findDocument(tx: Knex.Transaction, id: string): Promise<DocumentRow> {
  const found = await documents(tx)
    .where('documents.id', id)
    .whereNull('removed_at')
    .first<DocumentRow | undefined>();
  if (found === undefined) throw noSuchDocument();
  return found;
}

export function showDocument(row: DocumentRow) {
  return {
    id: row.id,
    businessId: row.business_id,
    matterId: row.matter_id,
    room: row.room,
    title: row.title,
    ext: row.ext,
    fileName: fileNameOf(row.title, row.ext),
    docType: row.doc_type,
    docTypeLabel: DOC_TYPES[row.doc_type] ?? row.doc_type,
    status: row.status,
    currentRevision: row.current_revision,
    party: row.party,
    docDate: dayOnly(row.doc_date),
    refNo: row.ref_no,
    summary: row.summary,
    origin: row.origin,
    checked: row.checked,
    size: Number(row.size),
    fingerprint: row.fingerprint,
    updatedAt: row.updated_at.toISOString(),
  };
}

export const showVersion = (
  row: VersionRow & { saved_by_name?: string | null; summary?: string | null },
) => ({
  n: row.n,
  size: Number(row.size),
  fingerprint: row.fingerprint,
  savedAt: row.saved_at.toISOString(),
  // Empty when it was saved on the shared Microsoft account and nobody was signed in to the app.
  savedBy: row.saved_by === null ? null : { id: row.saved_by, name: row.saved_by_name ?? null },
  note: row.note,
  // Batch 17: how it came, the role it was saved as, and the Microsoft account Word saved it under.
  how: row.how ?? null,
  role: row.saved_role ? (OFFICE_CATALOGUE.labelOf(row.saved_role) ?? row.saved_role) : null,
  wordAccount: row.word_account ?? null,
  // What this version says, in a line or two (Batch 17); empty until it is summarised.
  summary: row.summary ?? null,
});

/** Another paper of the Matter that has this title and this kind of file. */
export async function twinInMatter(
  tx: Knex.Transaction,
  matterId: string,
  title: string,
  ext: string,
  butNot?: string,
): Promise<DocumentRow | undefined> {
  return documents(tx)
    .where({ matter_id: matterId, ext })
    .whereNull('removed_at')
    .whereRaw('lower(title) = lower(?)', [title])
    .modify((q) => {
      if (butNot !== undefined) void q.whereNot('id', butNot);
    })
    .first<DocumentRow | undefined>();
}

export const titleTaken = (title: string) =>
  new Refusal(
    409,
    'ALREADY_EXISTS',
    `A paper named "${title}" is already in this Matter. Open it, or give this one a different title.`,
  );

/**
 * The paper or the version that already holds exactly this file in this office, if there is one:
 * the same fingerprint. A paper that was thrown away does not count.
 */
export async function alreadyFiled(
  tx: Knex.Transaction,
  campusId: string,
  fingerprint: string,
): Promise<DocumentRow | undefined> {
  const direct = await documents(tx)
    .where({ campus_id: campusId, fingerprint })
    .whereNull('removed_at')
    .first<DocumentRow | undefined>();
  if (direct !== undefined) return direct;
  return documents(tx)
    .join('versions', 'versions.document_id', 'documents.id')
    .where('documents.campus_id', campusId)
    .where('versions.fingerprint', fingerprint)
    .whereNull('documents.removed_at')
    .first<DocumentRow | undefined>('documents.*');
}

/** Adds the next version of a paper. The numbers run from 1 with no gap: the row of the paper is locked first. */
export async function addVersion(
  tx: Knex.Transaction,
  document: Pick<DocumentRow, 'id' | 'org_id' | 'campus_id'>,
  file: { versionId: string; fingerprint: string; size: number; savedAt: Date },
  savedBy: string | null,
  note: string | null = null,
  as: SavedAs = {},
): Promise<VersionRow> {
  await documents(tx).where('id', document.id).forUpdate().first('id');
  const [{ last } = { last: 0 }] = await versions(tx)
    .where('document_id', document.id)
    .max<{ last: number | null }[]>({ last: 'n' });
  const [made] = await versions(tx)
    .insert({
      org_id: document.org_id,
      campus_id: document.campus_id,
      document_id: document.id,
      n: (last ?? 0) + 1,
      vault_version_id: file.versionId,
      fingerprint: file.fingerprint,
      size: file.size,
      saved_at: file.savedAt,
      saved_by: savedBy,
      note,
      how: as.how ?? null,
      saved_role: as.role ?? null,
      saved_assignment_id: as.assignmentId ?? null,
      word_account: as.wordAccount ?? null,
    })
    .returning<VersionRow[]>('*');
  if (made === undefined) throw new Error('The version was not written.');
  return made;
}

/**
 * Takes a file from one place of the vault to another, as Microsoft allows it: inside a room it is
 * renamed where it is; between rooms it is copied with its history, and the copy is checked against
 * the fingerprint. Gives the file as it now is.
 *
 * Between rooms the first copy is not removed here. It is removed by `afterCommit`, once the paper's new
 * place is written down for good: so a request that fails at the last moment has lost nothing. What it
 * leaves behind then is a second copy, which the next try finds and takes as done.
 */
export async function carry(
  vault: Vault,
  from: { itemId: string; room: Room; fingerprint: string },
  to: Where,
  at: Date,
  afterCommit: (later: () => Promise<void>) => void,
): Promise<{ itemId: string; versionId: string }> {
  if (from.room === to.room) {
    const renamed = await vault.rename(from.itemId, { folder: to.folder, name: to.name });
    return { itemId: renamed.itemId, versionId: renamed.versionId };
  }
  const there = await vault.find(to);
  const copy =
    there !== undefined && there.fingerprint === from.fingerprint
      ? there
      : await vault.copy(from.itemId, to, { withHistory: true }, at);
  if (copy.fingerprint !== from.fingerprint) {
    await vault.remove(copy.itemId);
    throw new Error('The copy in the vault is not the same as the file it was made from.');
  }
  afterCommit(() => vault.remove(from.itemId));
  return { itemId: copy.itemId, versionId: copy.versionId };
}

/**
 * The papers of a Matter follow it: into the Matter it is merged into, or into its folder's new name
 * when it is renamed (the plan, "Merge twins": files and history follow).
 *
 * Each file is renamed inside its own room, so its id and its history in the vault stay the same.
 * Two papers with the same title cannot end up in one Matter: the merge is refused, naming the paper,
 * before anything is moved.
 */
export async function papersFollow(
  tx: Knex.Transaction,
  vault: Vault,
  business: Pick<BusinessRow, 'code'>,
  from: Pick<MatterRow, 'id' | 'title'>,
  into: Pick<MatterRow, 'id' | 'title'>,
): Promise<number> {
  const moving = await documents(tx)
    .where('matter_id', from.id)
    .whereNull('removed_at')
    .orderBy('id')
    .forUpdate()
    .select<DocumentRow[]>('*');
  if (from.id !== into.id) {
    for (const paper of moving) {
      if ((await twinInMatter(tx, into.id, paper.title, paper.ext)) !== undefined) {
        throw new Refusal(
          409,
          'ALREADY_EXISTS',
          `Both Matters hold a paper named "${paper.title}". Rename one of them, then merge.`,
        );
      }
    }
  }
  const folder = folderOf(business, into);
  for (const paper of moving) {
    await vault.rename(paper.vault_item_id, { folder, name: fileNameOf(paper.title, paper.ext) });
  }
  // The stamped copies of those papers follow too, inside the Records room, each under its own name.
  const stamped = await tx
    .withSchema('office')
    .table('revisions')
    .whereIn(
      'document_id',
      moving.map((paper) => paper.id),
    )
    .select<{ vault_item_id: string; file_name: string }[]>('vault_item_id', 'file_name');
  for (const each of stamped) {
    await vault.rename(each.vault_item_id, { folder, name: each.file_name });
  }
  if (from.id !== into.id && moving.length > 0) {
    await documents(tx)
      .whereIn(
        'id',
        moving.map((paper) => paper.id),
      )
      .update({ matter_id: into.id, updated_at: tx.fn.now() });
  }
  return moving.length;
}
