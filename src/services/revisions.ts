import type { Knex } from 'knex';
import { attributeWordSave } from './attribution';
import { Refusal } from '../http/errors';
import { readingsOf } from '../text/diff';
import { safeName, type Vault } from '../vault';
import type { BusinessRow } from './businesses';
import {
  addVersion,
  documents,
  folderOf,
  versions,
  type DocumentRow,
  type VersionRow,
} from './documents';
import type { MatterRow } from './matters';

/**
 * Stamped copies: Final is a stamp, pressed on a working file (laws 1, 2 and 6).
 *
 * The working file stays one living file, in pencil. A stamp freezes a copy of it into the Records room,
 * in ink: Rev 1, then Rev 2 for a change in content, or Rev 1.1 for a small correction. Every stamp says
 * who pressed it and why. The newest stamp that has not been withdrawn is the current one; the others
 * are superseded. Nothing is ever stamped twice with the same content, and a number is never used again.
 */
export interface RevisionRow {
  id: string;
  org_id: string;
  campus_id: string;
  document_id: string;
  major: number;
  minor: number;
  change_note: string;
  on_whose_word: string | null;
  from_version_id: string;
  vault_item_id: string;
  file_name: string;
  fingerprint: string;
  size: string;
  stamped_by: string;
  stamped_at: Date;
  withdrawn_at: Date | null;
  withdrawn_by: string | null;
  withdrawn_reason: string | null;
}

export const revisions = (tx: Knex.Transaction) => tx.withSchema('office').table('revisions');

/** "2" for a revision, "2.1" for its first small correction. */
export const labelOf = (row: Pick<RevisionRow, 'major' | 'minor'>): string =>
  row.minor === 0 ? String(row.major) : `${row.major}.${row.minor}`;

/** The day in India on which a moment falls, as year-month-day: the day a stamp carries. */
export const indiaDay = (at: Date): string =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(at);

/**
 * The name of a stamped copy inside the Records room: the Business's short code, the title with dashes,
 * the revision and the day (the plan: `SRU_Board-note_Rev01_2026-12-02.pdf`). It never leaves the office.
 */
export function stampedName(
  business: Pick<BusinessRow, 'code'>,
  paper: Pick<DocumentRow, 'title' | 'ext'>,
  revision: Pick<RevisionRow, 'major' | 'minor'>,
  at: Date,
): string {
  const title = safeName(paper.title).replace(/\s+/g, '-');
  const rev = `Rev${String(revision.major).padStart(2, '0')}${revision.minor === 0 ? '' : `.${revision.minor}`}`;
  const name = `${business.code}_${title}_${rev}_${indiaDay(at)}`;
  return paper.ext === '' ? name : `${name}.${paper.ext}`;
}

/** The name of a copy made for outside the office: the title, and nothing of its revision (law 7). */
export const outwardName = (paper: Pick<DocumentRow, 'title' | 'ext'>): string =>
  paper.ext === '' ? safeName(paper.title) : `${safeName(paper.title)}.${paper.ext}`;

/** Every stamped copy of a paper, newest first. */
export const revisionsOf = (tx: Knex.Transaction, documentId: string) =>
  revisions(tx)
    .where('document_id', documentId)
    .orderBy([
      { column: 'major', order: 'desc' },
      { column: 'minor', order: 'desc' },
    ])
    .select<RevisionRow[]>('*');

/** The current stamp among a paper's revisions, newest first: the newest that has not been withdrawn. */
export const currentOf = (newestFirst: readonly RevisionRow[]): RevisionRow | undefined =>
  newestFirst.find((each) => each.withdrawn_at === null);

export function showRevision(
  row: RevisionRow & { stamped_by_name?: string | null; from_version?: number | null },
  current: RevisionRow | undefined,
) {
  return {
    id: row.id,
    label: labelOf(row),
    changeNote: row.change_note,
    onWhoseWord: row.on_whose_word,
    stampedBy: { id: row.stamped_by, name: row.stamped_by_name ?? null },
    stampedAt: row.stamped_at.toISOString(),
    fromVersion: row.from_version ?? null,
    fileName: row.file_name,
    size: Number(row.size),
    fingerprint: row.fingerprint,
    current: current?.id === row.id,
    // Older than the current one, and not withdrawn: someone may still hold it.
    superseded: row.withdrawn_at === null && current !== undefined && current.id !== row.id,
    withdrawn:
      row.withdrawn_at === null
        ? null
        : { at: row.withdrawn_at.toISOString(), reason: row.withdrawn_reason },
  };
}

/**
 * Brings the app up to date with a working file before anything is decided about it: if Word saved it
 * since the app last looked, that state becomes the next version, with nobody named beside it.
 * Gives the paper as it now is, and its newest version.
 */
export async function catchUp(
  tx: Knex.Transaction,
  vault: Vault,
  paper: DocumentRow,
): Promise<{ paper: DocumentRow; newest: VersionRow }> {
  const inVault = await vault.stat(paper.vault_item_id);
  if (inVault === undefined) {
    throw new Refusal(
      409,
      'FILE_MISSING',
      'The file of this paper is no longer in the vault. Tell the records owner before going on.',
    );
  }
  if (inVault.fingerprint !== paper.fingerprint) {
    const { savedBy, ...as } = await attributeWordSave(tx, paper, inVault);
    await addVersion(
      tx,
      paper,
      {
        versionId: inVault.versionId,
        fingerprint: inVault.fingerprint,
        size: inVault.size,
        savedAt: inVault.savedAt,
      },
      savedBy,
      null,
      as,
    );
    const [updated] = await documents(tx)
      .where('id', paper.id)
      .update({ fingerprint: inVault.fingerprint, size: inVault.size, updated_at: tx.fn.now() })
      .returning<DocumentRow[]>('*');
    if (updated !== undefined) paper = updated;
  }
  const newest = await versions(tx)
    .where('document_id', paper.id)
    .orderBy('n', 'desc')
    .first<VersionRow | undefined>();
  if (newest === undefined) throw new Error('A paper has no version.');
  return { paper, newest };
}

export interface Stamp {
  size: 'revision' | 'correction';
  changeNote: string;
  onWhoseWord: string | null;
  by: string;
  at: Date;
}

/**
 * Presses the stamp: freezes a copy of the working file into Records and writes down which revision it
 * is. The paper's row is locked first, so two people pressing at once get two numbers, in order, and
 * the second is refused if nothing changed in between.
 */
export async function stamp(
  tx: Knex.Transaction,
  vault: Vault,
  locked: DocumentRow,
  business: BusinessRow,
  matter: MatterRow,
  given: Stamp,
): Promise<{ revision: RevisionRow; paper: DocumentRow }> {
  if (locked.room !== 'working') {
    throw new Refusal(
      409,
      'NOT_A_WORKING_PAPER',
      'Only a working paper is marked Final. This one is kept as it came, and is not changed.',
    );
  }
  const { paper, newest } = await catchUp(tx, vault, locked);
  // A suggestion nobody accepted never goes out (Batch 17, E2). A Final that still holds one would go
  // out without it, while the office reads it with it: the person accepts first (walk of 6 Dec).
  if (paper.ext.toLowerCase() === 'docx') {
    const open = readingsOf(await vault.read(paper.vault_item_id), 'docx').open;
    if (open > 0) {
      throw new Refusal(
        409,
        'SUGGESTIONS_OPEN',
        `This paper still holds ${open} suggestion${open === 1 ? '' : 's'} nobody accepted, and a Final goes out without ${open === 1 ? 'it' : 'them'}. Accept ${open === 1 ? 'it' : 'them'} beside the paper (or take ${open === 1 ? 'it' : 'them'} out in Word), then mark it Final.`,
      );
    }
  }
  const before = await revisionsOf(tx, paper.id);
  const current = currentOf(before);
  const last = before[0];

  if (current !== undefined && current.fingerprint === paper.fingerprint) {
    throw new Refusal(
      409,
      'NOTHING_CHANGED',
      `Nothing has changed since Rev ${labelOf(current)}. There is nothing new to mark Final.`,
    );
  }
  let number: { major: number; minor: number };
  if (given.size === 'revision') {
    number = { major: (last?.major ?? 0) + 1, minor: 0 };
  } else {
    if (current === undefined) {
      throw new Refusal(
        409,
        'NO_FINAL_YET',
        'There is no final yet to correct. Mark it Final as a new revision.',
      );
    }
    const lastOfIt = before.find((each) => each.major === current.major);
    number = { major: current.major, minor: (lastOfIt?.minor ?? 0) + 1 };
  }

  const fileName = stampedName(business, paper, number, given.at);
  const frozen = await vault.copy(
    paper.vault_item_id,
    { room: 'records', folder: folderOf(business, matter), name: fileName },
    { withHistory: false },
    given.at,
  );
  if (frozen.fingerprint !== paper.fingerprint) {
    await vault.remove(frozen.itemId);
    throw new Error('The stamped copy is not the same as the working file it was made from.');
  }

  const [revision] = await revisions(tx)
    .insert({
      org_id: paper.org_id,
      campus_id: paper.campus_id,
      document_id: paper.id,
      major: number.major,
      minor: number.minor,
      change_note: given.changeNote,
      on_whose_word: given.onWhoseWord,
      from_version_id: newest.id,
      vault_item_id: frozen.itemId,
      file_name: fileName,
      fingerprint: frozen.fingerprint,
      size: frozen.size,
      stamped_by: given.by,
      stamped_at: given.at,
    })
    .returning<RevisionRow[]>('*');
  if (revision === undefined) throw new Error('The revision was not written.');
  const [stamped] = await documents(tx)
    .where('id', paper.id)
    .update({ status: 'final', current_revision: labelOf(revision), updated_at: tx.fn.now() })
    .returning<DocumentRow[]>('*');
  if (stamped === undefined) throw new Error('The paper was not found again.');
  return { revision, paper: stamped };
}

/**
 * Withdraws a stamped copy, with the reason. The copy stays in Records, in ink, marked withdrawn: it is
 * never removed here. The paper's current revision becomes the newest one left, or none.
 */
export async function withdraw(
  tx: Knex.Transaction,
  revision: RevisionRow,
  given: { by: string; at: Date; reason: string },
): Promise<{ revision: RevisionRow; paper: DocumentRow } | 'already'> {
  const [done] = await revisions(tx)
    .where('id', revision.id)
    .whereNull('withdrawn_at')
    .update({
      withdrawn_at: given.at,
      withdrawn_by: given.by,
      withdrawn_reason: given.reason,
      updated_at: tx.fn.now(),
    })
    .returning<RevisionRow[]>('*');
  if (done === undefined) return 'already';
  const left = currentOf(await revisionsOf(tx, revision.document_id));
  const [paper] = await documents(tx)
    .where('id', revision.document_id)
    .update({
      status: left === undefined ? 'draft' : 'final',
      current_revision: left === undefined ? null : labelOf(left),
      updated_at: tx.fn.now(),
    })
    .returning<DocumentRow[]>('*');
  if (paper === undefined) throw new Error('The paper was not found again.');
  return { revision: done, paper };
}

/**
 * Reads what changed in the Working room of the vault since the last look: a working file that Word
 * saved becomes the next version of its paper, with nobody named beside it (the shared account saved
 * it, and the app cannot know whose hands were on the keys). A file the app does not know is counted,
 * and left alone. It is safe to run twice.
 */
export async function lookInWorking(
  tx: Knex.Transaction,
  vault: Vault,
  office: { orgId: string; campusId: string },
  at: Date,
): Promise<{ versions: number; strays: number; missing: number }> {
  const state = () => tx.withSchema('office').table('sync_state');
  const kept = await state()
    .where({ campus_id: office.campusId, room: 'working' })
    .forUpdate()
    .first<{ id: string; vault_cursor: string | null } | undefined>();
  const { changes, cursor } = await vault.changes('working', kept?.vault_cursor ?? null);
  const seen = { versions: 0, strays: 0, missing: 0 };

  for (const change of changes) {
    const paper = await documents(tx)
      .where({ campus_id: office.campusId, vault_item_id: change.itemId })
      .whereNull('removed_at')
      .forUpdate()
      .first<DocumentRow | undefined>();
    if (paper === undefined) {
      // Not a paper of the app: saved there by hand. It is counted so that someone can look.
      if (change.kind === 'saved') seen.strays += 1;
      continue;
    }
    if (change.kind === 'removed' || change.file === undefined) {
      seen.missing += 1;
      continue;
    }
    if (change.file.fingerprint === paper.fingerprint) continue;
    // The same save seen twice (two heartbeats, or a look and a heartbeat) is kept once.
    const known = await versions(tx)
      .where({ document_id: paper.id, fingerprint: change.file.fingerprint })
      .first<{ id: string } | undefined>('id');
    if (known !== undefined) {
      await documents(tx).where('id', paper.id).update({
        fingerprint: change.file.fingerprint,
        size: change.file.size,
        updated_at: tx.fn.now(),
      });
      continue;
    }
    const { savedBy, ...as } = await attributeWordSave(tx, paper, change.file);
    await addVersion(
      tx,
      paper,
      {
        versionId: change.file.versionId,
        fingerprint: change.file.fingerprint,
        size: change.file.size,
        savedAt: change.file.savedAt,
      },
      savedBy,
      null,
      as,
    );
    await documents(tx).where('id', paper.id).update({
      fingerprint: change.file.fingerprint,
      size: change.file.size,
      updated_at: tx.fn.now(),
    });
    seen.versions += 1;
  }

  if (kept === undefined) {
    await state().insert({
      org_id: office.orgId,
      campus_id: office.campusId,
      room: 'working',
      vault_cursor: cursor,
      checked_at: at,
    });
  } else {
    await state()
      .where('id', kept.id)
      .update({ vault_cursor: cursor, checked_at: at, updated_at: tx.fn.now() });
  }
  return seen;
}
