import type { Knex } from 'knex';
import type { Permission, Place } from '../access';
import { Refusal } from '../http/errors';
import {
  extensionOf,
  fingerprintOf,
  safeName,
  VaultError,
  type Vault,
  type VaultFile,
} from '../vault';
import { businesses, placeOfBusiness, type BusinessRow } from './businesses';
import { alreadyFiled, type DocumentRow } from './documents';
import { isKept } from './kinds';
import { matters, type MatterRow } from './matters';
import { detectPrintCode } from './prints';
import { suggestFromName } from './titles';

/**
 * The Inbox: every file that has arrived and is not filed yet (the plan, "Where files live").
 *
 * A file arrives in one of two ways: someone drops it in the app, or the sync notices it in the Inbox
 * folder of the shared Microsoft account, where Word and Excel save by habit. Either way the app takes
 * its fingerprint first, and the same file is never taken twice.
 */
export interface ArrivalRow {
  id: string;
  org_id: string;
  campus_id: string;
  vault_item_id: string;
  name: string;
  ext: string;
  size: string;
  fingerprint: string;
  source: 'upload' | 'sync' | 'scan' | 'mail' | 'ai';
  arrived_at: Date;
  arrived_by: string | null;
  /** Set when only the person who dropped it may see it until it is filed. */
  private_to: string | null;
  state: 'waiting' | 'filed' | 'removed';
  suggested: Suggested;
  document_id: string | null;
  handled_at: Date | null;
  handled_by: string | null;
  removed_reason: string | null;
}

/** What the app offers for a file's tags. It only offers: a person confirms. */
export interface Suggested {
  title?: string;
  businessId?: string;
  docDate?: string;
  /** Set when the same file is already filed: the paper that holds it. */
  sameAs?: string;
  /** Set when a print QR code was read from the scan: only the opaque code. */
  printCode?: string;
}

export const arrivals = (tx: Knex.Transaction) => tx.withSchema('office').table('arrivals');

export const noSuchArrival = () =>
  new Refusal(404, 'NOT_FOUND', 'There is no such file in the Inbox.');

export const showArrival = (row: ArrivalRow & { arrived_by_name?: string | null }) => ({
  id: row.id,
  name: row.name,
  ext: row.ext,
  size: Number(row.size),
  source: row.source,
  arrivedAt: row.arrived_at.toISOString(),
  // Empty when the sync noticed it: it was saved on the shared account, and nobody was signed in to the app.
  arrivedBy:
    row.arrived_by === null ? null : { id: row.arrived_by, name: row.arrived_by_name ?? null },
  private: row.private_to !== null,
  state: row.state,
  suggested: row.suggested,
  documentId: row.document_id,
});

/**
 * Where a person uses the Inbox, and how much of it they see.
 *
 * The Inbox belongs to the office as a whole, so whoever holds its permission for the whole office sees
 * everything that waits there. A person whose only role names one Business has no place in the office
 * as a whole: they use the Inbox through that Business, see only what they dropped themselves, and
 * what they drop is kept to them until it is filed.
 */
export function inboxPlace(
  access: { reachIn: (campusId: string) => { open: boolean; named: readonly string[] } },
  campusId: string,
): { place: Place; whole: boolean } {
  const reach = access.reachIn(campusId);
  const [named] = reach.named;
  if (reach.open || named === undefined) {
    return { place: { campusId, businessId: null }, whole: reach.open };
  }
  return { place: { campusId, businessId: named }, whole: false };
}

/** May this person see and handle this arrival? One kept to its dropper is "no such file" to everyone else. */
export const withinSight = (
  row: Pick<ArrivalRow, 'private_to'>,
  userId: string,
  whole: boolean,
): boolean => (row.private_to === null ? whole : row.private_to === userId);

/** The name a file came with, without any folder in front of it, and short enough to keep. */
export function arrivalName(sent: string): string {
  const last = sent.split(/[\\/]/).pop() ?? '';
  const name = last.replace(/\s+/g, ' ').trim().slice(0, 200);
  if (name === '' || name === '.' || name === '..') {
    throw new Refusal(400, 'INVALID_INPUT', 'Give the file its name, as it is on your computer.');
  }
  return name;
}

type May = { may: (permission: Permission, place: Place) => boolean };

/** Refuses a file that is already filed in this office, naming the paper if the person may see it. */
async function refuseIfFiled(
  tx: Knex.Transaction,
  campusId: string,
  fingerprint: string,
  access: May,
): Promise<void> {
  const same = await alreadyFiled(tx, campusId, fingerprint);
  if (same === undefined) return;
  throw await alreadyFiledRefusal(tx, same, access);
}

export async function alreadyFiledRefusal(
  tx: Knex.Transaction,
  same: DocumentRow,
  access: May,
): Promise<Refusal> {
  const business = await businesses(tx)
    .where('id', same.business_id)
    .first<BusinessRow | undefined>();
  const matter = await matters(tx).where('id', same.matter_id).first<MatterRow | undefined>();
  const visible =
    business !== undefined &&
    matter !== undefined &&
    access.may('office.document.view', placeOfBusiness(business)) &&
    (same.room !== 'confidential' ||
      access.may('office.confidential.open', placeOfBusiness(business)));
  return new Refusal(
    409,
    'ALREADY_FILED',
    visible
      ? `This same file is already filed: "${same.title}" in ${matter.title}, ${business.name}. It was not added again.`
      : 'This same file is already filed, in a place you cannot open. It was not added again. Ask the records owner.',
  );
}

/** Puts a file in the Inbox room under the name it came with, or the next free name like it. */
async function putInInbox(vault: Vault, name: string, bytes: Buffer, at: Date): Promise<VaultFile> {
  const ext = extensionOf(name);
  const stem = safeName(ext === '' ? name : name.slice(0, -(ext.length + 1)));
  for (let n = 1; n <= 50; n += 1) {
    const tried = `${n === 1 ? stem : `${stem} ~${n}`}${ext === '' ? '' : `.${ext}`}`;
    try {
      return await vault.put({ room: 'inbox', folder: '', name: tried }, bytes, at);
    } catch (err) {
      if (!(err instanceof VaultError && err.code === 'NAME_TAKEN')) throw err;
    }
  }
  throw new Refusal(
    409,
    'INBOX_FULL_OF_THAT_NAME',
    'Too many files with this name are waiting in the Inbox. File or remove some of them first.',
  );
}

/** The Businesses a person may file under, for what the app offers: their short codes, and their ids. */
async function codesWithinReach(
  tx: Knex.Transaction,
  campusId: string,
  access: May,
): Promise<Map<string, string>> {
  const all = await businesses(tx)
    .where({ campus_id: campusId, state: 'open' })
    .select<BusinessRow[]>('*');
  return new Map(
    all
      .filter((each) => access.may('office.inbox.file', placeOfBusiness(each)))
      .map((each) => [each.code, each.id]),
  );
}

function suggest(name: string, codes: Map<string, string>): Suggested {
  const offered = suggestFromName(name, [...codes.keys()]);
  const suggested: Suggested = {};
  if (offered.title !== '') suggested.title = offered.title;
  if (offered.docDate !== undefined) suggested.docDate = offered.docDate;
  const businessId =
    offered.businessCode === undefined ? undefined : codes.get(offered.businessCode);
  if (businessId !== undefined) suggested.businessId = businessId;
  return suggested;
}

export interface Incoming {
  orgId: string;
  campusId: string;
  name: string;
  bytes: Buffer;
  by: string;
  at: Date;
  /** Keep it to the person who dropped it until it is filed. */
  keepPrivate: boolean;
}

/**
 * Takes a file a person dropped in the app into the Inbox.
 * It is refused when it is a program, when it is empty, when the same file is already waiting, and
 * when the same file is already filed. Nothing is put in the vault until all of that is known.
 */
export async function takeIn(
  tx: Knex.Transaction,
  vault: Vault,
  incoming: Incoming,
  access: May,
): Promise<ArrivalRow> {
  const name = arrivalName(incoming.name);
  const ext = extensionOf(name);
  if (!isKept(ext)) {
    throw new Refusal(
      400,
      'NOT_A_PAPER',
      `A .${ext} file is a program, not a paper. It is not kept in the office's files.`,
    );
  }
  if (incoming.bytes.length === 0) {
    throw new Refusal(
      400,
      'EMPTY_FILE',
      'This file is empty. Check it on your computer and send it again.',
    );
  }
  const fingerprint = fingerprintOf(incoming.bytes);

  const waiting = await arrivals(tx)
    .where({ campus_id: incoming.campusId, fingerprint, state: 'waiting' })
    .first<ArrivalRow | undefined>();
  if (waiting !== undefined) {
    // A file someone else is keeping to themselves is not named.
    const named = waiting.private_to === null || waiting.private_to === incoming.by;
    throw new Refusal(
      409,
      'ALREADY_IN_INBOX',
      named
        ? `This same file is already waiting in the Inbox, as "${waiting.name}". It was not added again.`
        : 'This same file is already waiting in the Inbox. It was not added again.',
    );
  }
  await refuseIfFiled(tx, incoming.campusId, fingerprint, access);

  const file = await putInInbox(vault, name, incoming.bytes, incoming.at);
  try {
    const suggested = suggest(name, await codesWithinReach(tx, incoming.campusId, access));
    const printCode = await detectPrintCode(tx, incoming.campusId, incoming.bytes, ext);
    if (printCode !== undefined) suggested.printCode = printCode;
    const [made] = await arrivals(tx)
      .insert({
        org_id: incoming.orgId,
        campus_id: incoming.campusId,
        vault_item_id: file.itemId,
        name,
        ext,
        size: file.size,
        fingerprint,
        source: 'upload',
        arrived_at: incoming.at,
        arrived_by: incoming.by,
        private_to: incoming.keepPrivate ? incoming.by : null,
        suggested: JSON.stringify(suggested),
      })
      .returning<ArrivalRow[]>('*');
    if (made === undefined) throw new Error('The arrival was not written.');
    return made;
  } catch (err) {
    // The row was not kept, so the file must not stay behind in the vault as if it had arrived.
    await vault.remove(file.itemId);
    if ((err as { code?: string } | null)?.code === '23505') {
      throw new Refusal(
        409,
        'ALREADY_IN_INBOX',
        'This same file is already waiting in the Inbox. It was not added again.',
      );
    }
    throw err;
  }
}

/**
 * Reads what changed in the Inbox room of the vault since the last look, and brings it into the app:
 * a file saved there from Word or Excel becomes an arrival; a file taken out of the folder leaves the
 * list; a file saved again keeps its place, with its new fingerprint.
 *
 * Nobody was signed in to the app when such a file was saved, so it arrives with no name beside it.
 * It is safe to run twice: a file the app already knows is not taken again.
 */
export async function lookInInbox(
  tx: Knex.Transaction,
  vault: Vault,
  office: { orgId: string; campusId: string },
  at: Date,
  access: May,
): Promise<{ arrived: number; changed: number; left: number }> {
  const state = () => tx.withSchema('office').table('sync_state');
  const kept = await state()
    .where({ campus_id: office.campusId, room: 'inbox' })
    .forUpdate()
    .first<{ id: string; vault_cursor: string | null } | undefined>();
  const { changes, cursor } = await vault.changes('inbox', kept?.vault_cursor ?? null);
  const codes = await codesWithinReach(tx, office.campusId, access);
  const seen = { arrived: 0, changed: 0, left: 0 };

  for (const change of changes) {
    const known = await arrivals(tx)
      .where({ campus_id: office.campusId, vault_item_id: change.itemId })
      .first<ArrivalRow | undefined>();

    if (change.kind === 'removed' || change.file === undefined) {
      if (known?.state === 'waiting') {
        await arrivals(tx).where('id', known.id).update({
          state: 'removed',
          handled_at: at,
          removed_reason: 'It was taken out of the Inbox folder.',
          updated_at: tx.fn.now(),
        });
        seen.left += 1;
      }
      continue;
    }
    const file = change.file;
    if (known !== undefined) {
      if (known.state === 'waiting' && known.fingerprint !== file.fingerprint) {
        await arrivals(tx)
          .where('id', known.id)
          .update({ fingerprint: file.fingerprint, size: file.size, updated_at: tx.fn.now() });
        seen.changed += 1;
      }
      continue;
    }
    const twin = await arrivals(tx)
      .where({ campus_id: office.campusId, fingerprint: file.fingerprint, state: 'waiting' })
      .first<ArrivalRow | undefined>();
    // The same file saved twice under two names: one line in the Inbox is enough.
    if (twin !== undefined) continue;

    const ext = extensionOf(file.name);
    const suggested = suggest(file.name, codes);
    const same = await alreadyFiled(tx, office.campusId, file.fingerprint);
    if (same !== undefined) suggested.sameAs = same.id;
    if (ext === 'pdf' || ext === 'png' || ext === 'jpg' || ext === 'jpeg') {
      const printCode = await detectPrintCode(
        tx,
        office.campusId,
        await vault.read(file.itemId),
        ext,
      );
      if (printCode !== undefined) suggested.printCode = printCode;
    }
    await arrivals(tx).insert({
      org_id: office.orgId,
      campus_id: office.campusId,
      vault_item_id: file.itemId,
      name: file.name,
      ext,
      size: file.size,
      fingerprint: file.fingerprint,
      source: 'sync',
      arrived_at: file.savedAt,
      arrived_by: null,
      suggested: JSON.stringify(suggested),
    });
    seen.arrived += 1;
  }

  if (kept === undefined) {
    await state().insert({
      org_id: office.orgId,
      campus_id: office.campusId,
      room: 'inbox',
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
