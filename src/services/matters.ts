import type { Knex } from 'knex';
import { Refusal } from '../http/errors';
import { findBusiness, type BusinessRow } from './businesses';

export const MATTER_KINDS = ['standing', 'project'] as const;
export type MatterKind = (typeof MATTER_KINDS)[number];

export interface MatterRow {
  id: string;
  org_id: string;
  campus_id: string;
  business_id: string;
  title: string;
  kind: MatterKind;
  state: 'open' | 'closed' | 'merged';
  closed_at: Date | null;
  closed_reason: string | null;
  merged_into: string | null;
  created_by: string;
  created_at: Date;
  updated_at: Date;
}

export const matters = (tx: Knex.Transaction) => tx.withSchema('office').table('matters');

export const noSuchMatter = () => new Refusal(404, 'NOT_FOUND', 'There is no such Matter.');

/** A Matter with the Business it is in. The Business says where it is, and whether that place is limited. */
export async function findMatter(
  tx: Knex.Transaction,
  id: string,
): Promise<{ matter: MatterRow; business: BusinessRow }> {
  const matter = await matters(tx).where('id', id).first<MatterRow | undefined>();
  if (matter === undefined) throw noSuchMatter();
  return { matter, business: await findBusiness(tx, matter.business_id) };
}

export function showMatter(row: MatterRow) {
  return {
    id: row.id,
    businessId: row.business_id,
    title: row.title,
    kind: row.kind,
    state: row.state,
    closedAt: row.closed_at?.toISOString() ?? null,
    closedReason: row.closed_reason,
    mergedInto: row.merged_into,
  };
}

/** Nothing new is filed under a Business that is closed. */
export function refuseIfClosed(business: BusinessRow): void {
  if (business.state === 'closed') {
    throw new Refusal(
      409,
      'BUSINESS_CLOSED',
      `${business.name} is closed, so nothing new can be filed under it. Ask the records owner to reopen it.`,
    );
  }
}

const alreadyThere = (title: string, business: BusinessRow) =>
  new Refusal(
    409,
    'ALREADY_EXISTS',
    `"${title}" already exists in ${business.name}. Use it instead of creating a second one.`,
  );

const isTwice = (err: unknown): boolean => (err as { code?: string } | null)?.code === '23505';

async function twinOf(
  tx: Knex.Transaction,
  businessId: string,
  title: string,
  butNot?: string,
): Promise<MatterRow | undefined> {
  return matters(tx)
    .where('business_id', businessId)
    .whereNot('state', 'merged')
    .whereRaw('lower(title) = lower(?)', [title])
    .modify((q) => {
      if (butNot !== undefined) void q.whereNot('id', butNot);
    })
    .first<MatterRow | undefined>();
}

/** Creates a Matter in an open Business. A title that is already there is refused, by naming it. */
export async function createMatter(
  tx: Knex.Transaction,
  business: BusinessRow,
  given: { title: string; kind: MatterKind; by: string },
): Promise<MatterRow> {
  refuseIfClosed(business);
  const twin = await twinOf(tx, business.id, given.title);
  if (twin !== undefined) throw alreadyThere(twin.title, business);
  try {
    const [made] = await matters(tx)
      .insert({
        org_id: business.org_id,
        campus_id: business.campus_id,
        business_id: business.id,
        title: given.title,
        kind: given.kind,
        created_by: given.by,
      })
      .returning<MatterRow[]>('*');
    if (made === undefined) throw new Error('The Matter was not written.');
    return made;
  } catch (err) {
    if (isTwice(err)) throw alreadyThere(given.title, business);
    throw err;
  }
}

export interface MatterChange {
  title?: string;
  kind?: MatterKind;
}

const goneIntoAnother = () =>
  new Refusal(
    409,
    'MATTER_MERGED',
    'This Matter was merged into another one. Open that Matter instead.',
  );

/** Changes a Matter's title or kind. A merged Matter is never changed again. */
export async function changeMatter(
  tx: Knex.Transaction,
  row: MatterRow,
  business: BusinessRow,
  change: MatterChange,
): Promise<{ before: MatterChange; after: MatterChange; row: MatterRow } | 'unchanged'> {
  if (row.state === 'merged') throw goneIntoAnother();
  const before: MatterChange = {};
  const after: MatterChange = {};
  if (change.title !== undefined && change.title !== row.title) {
    before.title = row.title;
    after.title = change.title;
  }
  if (change.kind !== undefined && change.kind !== row.kind) {
    before.kind = row.kind;
    after.kind = change.kind;
  }
  if (Object.keys(after).length === 0) return 'unchanged';
  if (after.title !== undefined) {
    const twin = await twinOf(tx, row.business_id, after.title, row.id);
    if (twin !== undefined) throw alreadyThere(twin.title, business);
  }
  try {
    const [changed] = await matters(tx)
      .where('id', row.id)
      .whereNot('state', 'merged')
      .update({ ...after, updated_at: tx.fn.now() })
      .returning<MatterRow[]>('*');
    if (changed === undefined) throw goneIntoAnother();
    return { before, after, row: changed };
  } catch (err) {
    if (isTwice(err)) throw alreadyThere(after.title ?? row.title, business);
    throw err;
  }
}

/** Closes an open Matter, or reopens a closed one. Gives nothing when it was already as asked. */
export async function setMatterState(
  tx: Knex.Transaction,
  row: MatterRow,
  to: { state: 'closed'; reason: string; at: Date } | { state: 'open' },
): Promise<MatterRow | undefined> {
  if (row.state === 'merged') throw goneIntoAnother();
  const [changed] = await matters(tx)
    .where({ id: row.id, state: to.state === 'closed' ? 'open' : 'closed' })
    .update(
      to.state === 'closed'
        ? { state: 'closed', closed_at: to.at, closed_reason: to.reason, updated_at: tx.fn.now() }
        : { state: 'open', closed_at: null, closed_reason: null, updated_at: tx.fn.now() },
    )
    .returning<MatterRow[]>('*');
  return changed;
}

/**
 * What follows a Matter when it is merged into another: each later step that files something under a
 * Matter adds its own line here, so that files and history follow (the plan, "Merge twins").
 */
export type FollowsAMerge = (
  tx: Knex.Transaction,
  from: MatterRow,
  into: MatterRow,
) => Promise<void>;
const followers: FollowsAMerge[] = [];
export function onMerge(follow: FollowsAMerge): void {
  followers.push(follow);
}

/**
 * Merges one Matter into another of the same Business. The one that goes keeps its row and says where
 * it went; everything filed under it follows. Both rows are locked, in the order of their ids, so two
 * merges that cross each other cannot both go through.
 */
export async function mergeMatter(
  tx: Knex.Transaction,
  fromId: string,
  intoId: string,
): Promise<{ from: MatterRow; into: MatterRow; was: MatterRow['state'] }> {
  if (fromId === intoId) {
    throw new Refusal(400, 'INVALID_INPUT', 'Pick a different Matter to merge this one into.');
  }
  const locked = await matters(tx)
    .whereIn('id', [fromId, intoId])
    .orderBy('id')
    .forUpdate()
    .select<MatterRow[]>('*');
  const from = locked.find((each) => each.id === fromId);
  const into = locked.find((each) => each.id === intoId);
  if (from === undefined || into === undefined) throw noSuchMatter();
  if (from.business_id !== into.business_id) {
    throw new Refusal(
      400,
      'INVALID_INPUT',
      'Two Matters can be merged only inside the same Business.',
    );
  }
  if (from.state === 'merged') throw goneIntoAnother();
  if (into.state !== 'open') {
    throw new Refusal(
      409,
      'MATTER_NOT_OPEN',
      `"${into.title}" is not open. Merge into a Matter that is open, or reopen it first.`,
    );
  }
  const [gone] = await matters(tx)
    .where('id', from.id)
    .update({ state: 'merged', merged_into: into.id, updated_at: tx.fn.now() })
    .returning<MatterRow[]>('*');
  if (gone === undefined) throw noSuchMatter();
  for (const follow of followers) await follow(tx, gone, into);
  return { from: gone, into, was: from.state };
}
