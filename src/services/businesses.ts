import type { Knex } from 'knex';
import type { Place } from '../access';
import { Refusal } from '../http/errors';

/** What a Business is: anything the Chairman runs that has its own letterhead. */
export const BUSINESS_KINDS = ['institution', 'company', 'trust', 'office'] as const;
export type BusinessKind = (typeof BUSINESS_KINDS)[number];

export interface BusinessRow {
  id: string;
  org_id: string;
  campus_id: string;
  code: string;
  name: string;
  kind: BusinessKind;
  limited: boolean;
  state: 'open' | 'closed';
  closed_at: Date | null;
  closed_reason: string | null;
  created_by: string;
  created_at: Date;
  updated_at: Date;
}

export const businesses = (tx: Knex.Transaction) => tx.withSchema('office').table('businesses');

/** The office as a whole: where the list of Businesses, the roles and the settings are kept. */
export const officeAsAWhole = (campusId: string): Place => ({ campusId, businessId: null });

/** Where a Business's own things are done. A limited Business says so, and only a role that names it reaches it. */
export const placeOfBusiness = (row: Pick<BusinessRow, 'id' | 'campus_id' | 'limited'>): Place => ({
  campusId: row.campus_id,
  businessId: row.id,
  limited: row.limited,
});

export const noSuchBusiness = () => new Refusal(404, 'NOT_FOUND', 'There is no such Business.');

/** A Business by its id, or the refusal a person reads. Row-level security has already kept it to the pass's reach. */
export async function findBusiness(tx: Knex.Transaction, id: string): Promise<BusinessRow> {
  const found = await businesses(tx).where('id', id).first<BusinessRow | undefined>();
  if (found === undefined) throw noSuchBusiness();
  return found;
}

/**
 * Asks "may this person do this route's thing in this Business?", for a route about something filed
 * under it. A limited Business is hidden from everyone who is not named: to them it is "no such
 * Business", never "not allowed", so that asking cannot show that it exists.
 */
export function enterBusiness(
  access: { requireAt: (place: Place) => void },
  business: Pick<BusinessRow, 'id' | 'campus_id' | 'limited'>,
): Place {
  const place = placeOfBusiness(business);
  try {
    access.requireAt(place);
  } catch (err) {
    // A person who holds a role for this Business already knows it exists: tell them to switch role
    // (walk, 10 Dec). Everyone else is told it does not exist.
    if (
      business.limited &&
      err instanceof Refusal &&
      err.status === 403 &&
      err.code !== 'WRONG_ROLE' &&
      err.code !== 'CHOOSE_ROLE'
    )
      throw noSuchBusiness();
    throw err;
  }
  return place;
}

/** A Business as a screen is given it. `mayEnter` says whether the person may open what is filed under it. */
export function showBusiness(row: BusinessRow, mayEnter: boolean) {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    kind: row.kind,
    limited: row.limited,
    state: row.state,
    closedAt: row.closed_at?.toISOString() ?? null,
    closedReason: row.closed_reason,
    mayEnter,
  };
}

/** A name as it is kept: no space at either end, and one space between words. */
export const tidy = (words: string): string => words.replace(/\s+/g, ' ').trim();

const alreadyThere = (row: Pick<BusinessRow, 'name' | 'code'>) =>
  new Refusal(
    409,
    'ALREADY_EXISTS',
    `${row.name} (${row.code}) already exists. Open it instead of creating a second one.`,
  );

/** The Business in this office that already has this code or this name, if there is one. */
async function twinOf(
  tx: Knex.Transaction,
  campusId: string,
  like: { code?: string; name?: string },
  butNot?: string,
): Promise<BusinessRow | undefined> {
  return businesses(tx)
    .where('campus_id', campusId)
    .andWhere((either) => {
      void either.whereRaw('false');
      if (like.code !== undefined) void either.orWhere('code', like.code);
      if (like.name !== undefined) void either.orWhereRaw('lower(name) = lower(?)', [like.name]);
    })
    .modify((q) => {
      if (butNot !== undefined) void q.whereNot('id', butNot);
    })
    .first<BusinessRow | undefined>();
}

/** PostgreSQL's own word for "this would be there twice": two people pressed at the same moment. */
const isTwice = (err: unknown): boolean => (err as { code?: string } | null)?.code === '23505';

export interface NewBusiness {
  orgId: string;
  campusId: string;
  code: string;
  name: string;
  kind: BusinessKind;
  limited: boolean;
  by: string;
}

/**
 * Creates a Business, with its first Matter, General, for papers that fit no project.
 * A code or a name that is already there is refused, by naming the Business that has it.
 */
export async function createBusiness(
  tx: Knex.Transaction,
  given: NewBusiness,
): Promise<{ business: BusinessRow; generalMatterId: string }> {
  const twin = await twinOf(tx, given.campusId, { code: given.code, name: given.name });
  if (twin !== undefined) throw alreadyThere(twin);

  let made: BusinessRow | undefined;
  try {
    [made] = await businesses(tx)
      .insert({
        org_id: given.orgId,
        campus_id: given.campusId,
        code: given.code,
        name: given.name,
        kind: given.kind,
        limited: given.limited,
        created_by: given.by,
      })
      .returning<BusinessRow[]>('*');
  } catch (err) {
    if (isTwice(err)) throw alreadyThere(given);
    throw err;
  }
  if (made === undefined) throw new Error('The Business was not written.');

  const [general] = await tx
    .withSchema('office')
    .table('matters')
    .insert({
      org_id: made.org_id,
      campus_id: made.campus_id,
      business_id: made.id,
      title: 'General',
      kind: 'standing',
      created_by: given.by,
    })
    .returning<{ id: string }[]>('id');
  if (general === undefined) throw new Error('The first Matter was not written.');

  return { business: made, generalMatterId: general.id };
}

export interface BusinessChange {
  name?: string;
  kind?: BusinessKind;
  limited?: boolean;
}

/**
 * Changes the name, the kind, or who may see a Business. Never its code.
 * Gives the row as it was and as it is, or nothing changed when what was sent is what is there.
 */
export async function changeBusiness(
  tx: Knex.Transaction,
  row: BusinessRow,
  change: BusinessChange,
): Promise<{ before: BusinessChange; after: BusinessChange; row: BusinessRow } | 'unchanged'> {
  const before: BusinessChange = {};
  const after: BusinessChange = {};
  if (change.name !== undefined && change.name !== row.name) {
    before.name = row.name;
    after.name = change.name;
  }
  if (change.kind !== undefined && change.kind !== row.kind) {
    before.kind = row.kind;
    after.kind = change.kind;
  }
  if (change.limited !== undefined && change.limited !== row.limited) {
    before.limited = row.limited;
    after.limited = change.limited;
  }
  if (Object.keys(after).length === 0) return 'unchanged';

  if (after.name !== undefined) {
    const twin = await twinOf(tx, row.campus_id, { name: after.name }, row.id);
    if (twin !== undefined) throw alreadyThere(twin);
  }
  try {
    const [changed] = await businesses(tx)
      .where('id', row.id)
      .update({ ...after, updated_at: tx.fn.now() })
      .returning<BusinessRow[]>('*');
    if (changed === undefined) throw noSuchBusiness();
    return { before, after, row: changed };
  } catch (err) {
    if (isTwice(err)) throw alreadyThere({ name: after.name ?? row.name, code: row.code });
    throw err;
  }
}

/**
 * Closes an open Business, or reopens a closed one. Two people may press at the same moment: only one
 * update finds it in the state it was in. Gives nothing when it was already as asked.
 */
export async function setBusinessState(
  tx: Knex.Transaction,
  row: BusinessRow,
  to: { state: 'closed'; reason: string; at: Date } | { state: 'open' },
): Promise<BusinessRow | undefined> {
  const [changed] = await businesses(tx)
    .where({ id: row.id, state: to.state === 'closed' ? 'open' : 'closed' })
    .update(
      to.state === 'closed'
        ? { state: 'closed', closed_at: to.at, closed_reason: to.reason, updated_at: tx.fn.now() }
        : { state: 'open', closed_at: null, closed_reason: null, updated_at: tx.fn.now() },
    )
    .returning<BusinessRow[]>('*');
  return changed;
}
