import type { Knex } from 'knex';
import { extensionOf, type Vault } from '../vault';
import type { BusinessRow } from './businesses';
import { documents, type DocumentRow } from './documents';
import { isKept } from './kinds';
import { matters, type MatterRow } from './matters';

/**
 * Old files (the plan, "Old files move in three passes").
 *
 * Pass 1: every old folder is copied into the Legacy room as it is. The app lists each file there as a
 * paper of the Legacy room, read only, under its Business's "Old files" Matter, so nothing is outside
 * the vault and everything is searchable. A file under a folder named by a Business's short code goes to
 * that Business; any other goes to the Business chosen for the look.
 * Pass 2: each paper is filed properly as it is touched (the file card's "File it properly").
 * Pass 3: the rest are filed in bulk, and exact twins are merged.
 */
export const OLD_FILES = 'Old files';

/** The "Old files" Matter of a Business, made the first time it is needed. */
export async function oldFilesMatter(
  tx: Knex.Transaction,
  business: BusinessRow,
  by: string,
): Promise<MatterRow> {
  const had = await matters(tx)
    .where({ business_id: business.id, title: OLD_FILES, kind: 'standing' })
    .whereNot('state', 'merged')
    .first<MatterRow | undefined>();
  if (had !== undefined) return had;
  const [made] = await matters(tx)
    .insert({
      org_id: business.org_id,
      campus_id: business.campus_id,
      business_id: business.id,
      title: OLD_FILES,
      kind: 'standing',
      created_by: by,
    })
    .returning<MatterRow[]>('*');
  if (made === undefined) throw new Error('The Old files Matter was not made.');
  return made;
}

/** The title of an old file: its folders and its name, so two files of one name stay apart. */
export function legacyTitle(folder: string, name: string): string {
  const stem = name.replace(/\.[^.]*$/, '').trim() || name;
  const parts = folder
    .split('/')
    .map((part) => part.trim())
    .filter((part) => part !== '');
  return [...parts, stem].join(' › ').slice(0, 300);
}

/** Lists the files new in the Legacy room since the last look. Gives how many were listed. */
export async function lookInLegacy(
  tx: Knex.Transaction,
  vault: Vault,
  office: { orgId: string; campusId: string },
  at: Date,
  by: string,
  fallback: BusinessRow,
  byCode: ReadonlyMap<string, BusinessRow>,
): Promise<{ listed: number; skipped: number }> {
  const state = () => tx.withSchema('office').table('sync_state');
  const kept = await state()
    .where({ campus_id: office.campusId, room: 'legacy' })
    .forUpdate()
    .first<{ id: string; vault_cursor: string | null } | undefined>();
  const { changes, cursor } = await vault.changes('legacy', kept?.vault_cursor ?? null);
  const seen = { listed: 0, skipped: 0 };

  for (const change of changes) {
    // Legacy is read only: a file that leaves it was filed properly, or someone tidied the old folders.
    if (change.kind === 'removed' || change.file === undefined) continue;
    // A program file found among old folders is never brought in.
    if (!isKept(extensionOf(change.file.name))) {
      seen.skipped += 1;
      continue;
    }
    const known = await documents(tx)
      .where({ campus_id: office.campusId, vault_item_id: change.itemId })
      .first<DocumentRow | undefined>();
    if (known !== undefined) {
      seen.skipped += 1;
      continue;
    }
    const top = change.file.folder.split('/').find((part) => part.trim() !== '') ?? '';
    const business = byCode.get(top.trim().toUpperCase()) ?? fallback;
    const folder =
      business === fallback || top === ''
        ? change.file.folder
        : change.file.folder.slice(change.file.folder.indexOf(top) + top.length);
    const matter = await oldFilesMatter(tx, business, by);
    const ext = extensionOf(change.file.name);
    let title = legacyTitle(folder, change.file.name);
    // Two old files of the same name and folder: the second gets a number, never a refusal.
    for (let n = 2; ; n += 1) {
      const twin = await documents(tx)
        .where({ matter_id: matter.id, ext })
        .whereNull('removed_at')
        .whereRaw('lower(title) = lower(?)', [title])
        .first<{ id: string } | undefined>('id');
      if (twin === undefined) break;
      title = `${legacyTitle(folder, change.file.name)} (${n})`;
    }
    await documents(tx).insert({
      org_id: office.orgId,
      campus_id: office.campusId,
      business_id: business.id,
      matter_id: matter.id,
      room: 'legacy',
      title,
      ext,
      doc_type: 'other',
      status: 'legacy',
      origin: 'legacy',
      checked: true,
      vault_item_id: change.itemId,
      fingerprint: change.file.fingerprint,
      size: change.file.size,
      created_by: by,
      created_at: at,
    });
    seen.listed += 1;
  }

  if (kept === undefined) {
    await state().insert({
      org_id: office.orgId,
      campus_id: office.campusId,
      room: 'legacy',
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
