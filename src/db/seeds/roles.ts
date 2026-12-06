import type { Knex } from 'knex';
import { SCHEMA } from '../knex';
import { setScope } from '../scope';
import { BUSINESS } from './businesses';
import { PERSON, SEEDED_AT } from './people-and-structure';

/**
 * The roles of the example people, for the practice database and the dev page.
 *
 * Each role is held for the whole office, but the last two, which name the limited Business. Babu holds
 * two, so that the role switcher has something to switch. Kiran's only role names one Business: it is
 * all he sees. Anil, Mohan, the students and the visitor hold no role, and so cannot enter.
 */
const role = (
  n: number,
  person: { id: string; orgId: string; campusId: string },
  key: string,
  businessId: string | null = null,
) => ({
  id: `${person.orgId.slice(0, 2)}500000-0000-4000-8000-${String(n).padStart(12, '0')}`,
  org_id: person.orgId,
  campus_id: person.campusId,
  user_id: person.id,
  role: key,
  business_id: businessId,
  created_at: SEEDED_AT,
  updated_at: SEEDED_AT,
});

export const SEEDED_ROLES = [
  role(1, PERSON.anand, 'records_owner'),
  role(2, PERSON.babu, 'staff'),
  role(3, PERSON.babu, 'confidential_reader'),
  role(4, PERSON.suresh, 'staff'),
  role(5, PERSON.drIyer, 'chairman'),
  role(6, PERSON.msFarah, 'admin'),
  role(7, PERSON.meena, 'staff'),
  role(1, PERSON.ravi, 'records_owner'),
  // Named for the limited Business: nobody else in the office can see it, but the Chairman.
  role(8, PERSON.anand, 'records_owner', BUSINESS.family.id),
  role(9, PERSON.kiran, 'staff', BUSINESS.family.id),
] as const;

/** Loads the roles above, one organisation at a time, each inside its own scope. Running it again changes nothing. */
export async function seedRoles(trx: Knex.Transaction): Promise<void> {
  for (const orgId of new Set(SEEDED_ROLES.map((each) => each.org_id))) {
    const mine = SEEDED_ROLES.filter((each) => each.org_id === orgId);
    const first = mine[0];
    if (first === undefined) continue;
    await setScope(trx, {
      orgId,
      campusId: first.campus_id,
      campusScope: 'ALL',
      allowedCampuses: [],
    });
    await trx.withSchema(SCHEMA).table('user_roles').insert(mine).onConflict('id').merge();
  }
}
