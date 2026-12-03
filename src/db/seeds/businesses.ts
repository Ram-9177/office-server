import type { Knex } from 'knex';
import { SCHEMA } from '../knex';
import { setScope } from '../scope';
import { CAMPUS, PERSON, SEEDED_AT } from './people-and-structure';

/**
 * Made-up Businesses and Matters for the practice database and the tests. None of them is real.
 *
 * The first office has four: the Chairman's Office itself, which exists from day one for papers that
 * belong to no single Business; a university; a trust; and one limited to named people. The other
 * office and the other organisation have one each, so that the tests can prove nobody sees across.
 */
function business(
  n: number,
  campus: { id: string; orgId: string },
  code: string,
  name: string,
  kind: 'institution' | 'company' | 'trust' | 'office',
  createdBy: { id: string },
  limited = false,
) {
  return {
    id: `${campus.orgId.slice(0, 2)}400000-0000-4000-8000-${String(n).padStart(12, '0')}`,
    orgId: campus.orgId,
    campusId: campus.id,
    code,
    name,
    kind,
    limited,
    createdBy: createdBy.id,
  };
}

export const BUSINESS = {
  uni: business(1, CAMPUS.aMain, 'SRU', 'Sunrise University', 'institution', PERSON.anand),
  trust: business(2, CAMPUS.aMain, 'SET', 'Sunrise Educational Trust', 'trust', PERSON.anand),
  cityTrust: business(3, CAMPUS.aCity, 'CCT', 'City Charitable Trust', 'trust', PERSON.meena),
  co: business(4, CAMPUS.aMain, 'CO', "Chairman's Office", 'office', PERSON.anand),
  /** Limited to named people: Anand and Kiran are named for it (`roles.ts`). */
  family: business(5, CAMPUS.aMain, 'FH', 'Family Holdings', 'company', PERSON.anand, true),
  northSchool: business(1, CAMPUS.bNorth, 'NPS', 'North Public School', 'institution', PERSON.ravi),
} as const;
type Business = (typeof BUSINESS)[keyof typeof BUSINESS];

function matter(n: number, of: Business, title: string, kind: 'standing' | 'project') {
  return {
    id: `${of.orgId.slice(0, 2)}410000-0000-4000-8000-${String(n).padStart(12, '0')}`,
    orgId: of.orgId,
    campusId: of.campusId,
    businessId: of.id,
    title,
    kind,
    createdBy: of.createdBy,
  };
}

export const MATTER = {
  uniGeneral: matter(1, BUSINESS.uni, 'General', 'standing'),
  trustGeneral: matter(2, BUSINESS.trust, 'General', 'standing'),
  cityGeneral: matter(3, BUSINESS.cityTrust, 'General', 'standing'),
  coGeneral: matter(4, BUSINESS.co, 'General', 'standing'),
  familyGeneral: matter(5, BUSINESS.family, 'General', 'standing'),
  /** The plan's example: a DPR that goes final five times. */
  hostelDpr: matter(6, BUSINESS.uni, 'Hostel Block DPR', 'project'),
  /** A standing Matter never ends. */
  banking: matter(7, BUSINESS.uni, 'Banking', 'standing'),
  northGeneral: matter(1, BUSINESS.northSchool, 'General', 'standing'),
} as const;

const stamps = { created_at: SEEDED_AT, updated_at: SEEDED_AT };

/** Loads the rows above, one organisation at a time, each inside its own scope. Running it again changes nothing. */
export async function seedBusinesses(trx: Knex.Transaction): Promise<void> {
  const all = Object.values(BUSINESS);
  for (const orgId of new Set(all.map((each) => each.orgId))) {
    const mine = all.filter((each) => each.orgId === orgId);
    const first = mine[0];
    if (first === undefined) continue;
    await setScope(trx, {
      orgId,
      campusId: first.campusId,
      campusScope: 'ALL',
      allowedCampuses: [],
    });
    await trx
      .withSchema(SCHEMA)
      .table('businesses')
      .insert(
        mine.map((each) => ({
          id: each.id,
          org_id: each.orgId,
          campus_id: each.campusId,
          code: each.code,
          name: each.name,
          kind: each.kind,
          limited: each.limited,
          created_by: each.createdBy,
          ...stamps,
        })),
      )
      .onConflict('id')
      .ignore();
    await trx
      .withSchema(SCHEMA)
      .table('matters')
      .insert(
        Object.values(MATTER)
          .filter((each) => each.orgId === orgId)
          .map((each) => ({
            id: each.id,
            org_id: each.orgId,
            campus_id: each.campusId,
            business_id: each.businessId,
            title: each.title,
            kind: each.kind,
            created_by: each.createdBy,
            ...stamps,
          })),
      )
      .onConflict('id')
      .ignore();
  }
}
