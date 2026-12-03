import type { Knex } from 'knex';
import { Refusal } from '../http/errors';
import type { Grant } from './access';
import type { Catalogue, Permission } from './catalogue';

/**
 * The roles a person holds at a moment, within reach of the pass of the request.
 *
 * A role with a start counts from that moment; a role with an end counts until that moment, and not
 * at it. "Now" is given by the caller, from Office's clock, so that a test can move it.
 * Row-level security keeps this to the campuses the pass reaches: a role held in another campus is
 * not seen, and so cannot be used, with a pass for this one.
 *
 * It is read for every request. So a role that was taken away stops working at the very next call.
 */
export async function liveGrants(
  tx: Knex.Transaction,
  userId: string,
  now: Date,
): Promise<Grant[]> {
  const found = await tx
    .withSchema('office')
    .table('user_roles')
    .where('user_id', userId)
    .andWhere((dates) => {
      void dates.whereNull('starts_at').orWhere('starts_at', '<=', now);
    })
    .andWhere((dates) => {
      void dates.whereNull('ends_at').orWhere('ends_at', '>', now);
    })
    .orderBy(['created_at', 'id'])
    .select<{ id: string; role: string; campus_id: string; business_id: string | null }[]>(
      'id',
      'role',
      'campus_id',
      'business_id',
    );

  return found.map((row) => ({
    assignmentId: row.id,
    role: row.role,
    campusId: row.campus_id,
    businessId: row.business_id,
  }));
}

/**
 * The "no" for a person who holds a permission nowhere.
 *
 * If a role of theirs that held it has ended, they are told so: the screen they are looking at was
 * opened while they still held it, and "not allowed" alone would not tell them why their work was not
 * saved. Otherwise they get the ordinary sentence. It is asked only when a call is being refused.
 */
export async function refusalAtTheGate(
  tx: Knex.Transaction,
  catalogue: Catalogue,
  userId: string,
  permission: Permission,
  now: Date,
): Promise<Refusal> {
  const ended = await tx
    .withSchema('office')
    .table('user_roles')
    .where('user_id', userId)
    .andWhere('ends_at', '<=', now)
    .distinct<{ role: string }[]>('role');

  if (ended.some((each) => catalogue.holds(each.role, permission))) {
    return new Refusal(
      403,
      'ROLE_ENDED',
      'Your role for this has ended, so this was not saved. If that is wrong, ask the person who gives the roles.',
    );
  }
  return new Refusal(
    403,
    'NOT_ALLOWED',
    'You are not allowed to do this. If you think you should be, ask the person who gives the roles.',
  );
}
