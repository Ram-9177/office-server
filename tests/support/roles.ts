import type { Knex } from 'knex';
import { CAMPUS } from '../../src/db/seeds/people-and-structure';

/**
 * Made-up businesses for the tests. Businesses get a table of their own in step 1.1; until then a office
 * is only its id.
 */
export const BUSINESS = {
  uni: { id: '0a400000-0000-4000-8000-000000000001', campusId: CAMPUS.aMain.id },
  trust: { id: '0a400000-0000-4000-8000-000000000002', campusId: CAMPUS.aMain.id },
  cityTrust: { id: '0a400000-0000-4000-8000-000000000003', campusId: CAMPUS.aCity.id },
  northSchool: { id: '0b400000-0000-4000-8000-000000000001', campusId: CAMPUS.bNorth.id },
} as const;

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
