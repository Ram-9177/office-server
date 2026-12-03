import type { Knex } from 'knex';
import { PERSON } from '../../src/db/seeds/people-and-structure';

/** The made-up Businesses of the seeds: a test names one by its key. */
export { BUSINESS } from '../../src/db/seeds/businesses';

/**
 * A made-up Business of its own for one test, with the id the test gives it. It is written through
 * PostgreSQL's first login, the way a seed would write it. Its code is made from the end of its id.
 */
export async function makeBusiness(
  root: Knex,
  id: string,
  of: { orgId: string; campusId: string; id: string } = PERSON.anand,
  limited = false,
): Promise<string> {
  const tail = id.slice(-4).toUpperCase();
  await root
    .withSchema('office')
    .table('businesses')
    .insert({
      id,
      org_id: of.orgId,
      campus_id: of.campusId,
      code: `T${tail}`,
      name: `Test Business ${tail}`,
      kind: 'company',
      limited,
      created_by: of.id,
    })
    .onConflict('id')
    .ignore();
  return id;
}

export interface RoleGiven {
  /** The campus the role is held in. The person's own campus unless said. */
  campusId?: string;
  /** One office, or nothing for every office of the campus. */
  businessId?: string | null;
  startsAt?: string | null;
  endsAt?: string | null;
}

/**
 * Gives a made-up person a role, the way the admin's screen of step 1.2 will. Gives back the id of
 * the assignment. It is written through PostgreSQL's first login: the API login may only read roles.
 */
export async function giveRole(
  root: Knex,
  person: { id: string; orgId: string; campusId: string },
  role: string,
  where: RoleGiven = {},
): Promise<string> {
  const [made] = await root
    .withSchema('office')
    .table('user_roles')
    .insert({
      org_id: person.orgId,
      campus_id: where.campusId ?? person.campusId,
      user_id: person.id,
      role,
      business_id: where.businessId ?? null,
      starts_at: where.startsAt ?? null,
      ends_at: where.endsAt ?? null,
    })
    .returning<{ id: string }[]>('id');
  if (made === undefined) throw new Error('The role was not written.');
  return made.id;
}
