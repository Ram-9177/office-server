import type { Knex } from 'knex';
import { SCHEMA } from '../knex';
import { setScope } from '../scope';

/**
 * Made-up people and structure for the practice database and the tests.
 *
 * Nobody here is real. The first organisation stands for the group the Chairman runs, and its first
 * campus for his office. The second campus and the second organisation exist so that the tests can
 * prove that a person sees only their own organisation and campus.
 *
 * Every id and every time is fixed, so a reset gives the same rows on every machine, every time.
 */
export const SEEDED_AT = '2026-11-01T00:00:00+05:30';

/** A fixed, readable id: `0a3…-000000000007` is the 7th person of organisation A. */
function id(group: string, n: number): string {
  return `${group}-0000-4000-8000-${String(n).padStart(12, '0')}`;
}

export const ORG = {
  /** The first organisation: where the example people work, eat and study. */
  a: id('0a000000', 1),
  /** Another organisation on the same platform. Nothing of it may ever show at the first. */
  b: id('0b000000', 1),
} as const;

export const CAMPUS = {
  aMain: { id: id('0a100000', 1), orgId: ORG.a, name: 'Head Office' },
  aCity: { id: id('0a100000', 2), orgId: ORG.a, name: 'City Office' },
  bNorth: { id: id('0b100000', 1), orgId: ORG.b, name: 'North Office' },
  bSouth: { id: id('0b100000', 2), orgId: ORG.b, name: 'South Office' },
} as const;
type Campus = (typeof CAMPUS)[keyof typeof CAMPUS];

function department(n: number, campus: Campus, name: string, group = '0a200000') {
  return { id: id(group, n), orgId: campus.orgId, campusId: campus.id, name };
}

export const DEPARTMENT = {
  office: department(1, CAMPUS.aMain, 'Secretariat'),
  projects: department(2, CAMPUS.aMain, 'Projects'),
  accounts: department(3, CAMPUS.aMain, 'Accounts'),
  internalAudit: department(4, CAMPUS.aMain, 'Internal Audit'),
  management: department(5, CAMPUS.aMain, 'Management'),
  engineering: department(6, CAMPUS.aMain, 'School of Engineering'),
  cityOffice: department(7, CAMPUS.aCity, 'Secretariat'),
  northOffice: department(1, CAMPUS.bNorth, 'Secretariat', '0b200000'),
  southOffice: department(2, CAMPUS.bSouth, 'Secretariat', '0b200000'),
} as const;
type Department = (typeof DEPARTMENT)[keyof typeof DEPARTMENT];

function person(
  n: number,
  name: string,
  campus: Campus,
  in_: Department | null,
  group = '0a300000',
) {
  return {
    id: id(group, n),
    orgId: campus.orgId,
    campusId: campus.id,
    departmentId: in_?.id ?? null,
    name,
  };
}

/**
 * The example people stand for whoever holds the post that day.
 * Their roles in the office are in `roles.ts`; here they are only people.
 */
export const PERSON = {
  /** The records owner: the Chairman's executive secretary. */
  anand: person(1, 'Anand', CAMPUS.aMain, DEPARTMENT.office),
  /** Office staff. He is also trusted with the Confidential room. */
  babu: person(2, 'Babu', CAMPUS.aMain, DEPARTMENT.office),
  /** Projects: works on DPRs. Holds no role in the office until one is given. */
  kiran: person(3, 'Kiran', CAMPUS.aMain, DEPARTMENT.projects),
  /** Projects. Holds no role in the office until one is given. */
  anil: person(4, 'Anil', CAMPUS.aMain, DEPARTMENT.projects),
  /** An outside consultant: in no department. Office staff. */
  suresh: person(5, 'Suresh', CAMPUS.aMain, null),
  /** Accounts. Holds no role in the office until one is given. */
  mohan: person(6, 'Mohan', CAMPUS.aMain, DEPARTMENT.accounts),
  /** The Chairman. */
  drIyer: person(7, 'Dr Iyer', CAMPUS.aMain, DEPARTMENT.management),
  /** The admin: she runs the system and does not read the papers. */
  msFarah: person(8, 'Ms Farah', CAMPUS.aMain, DEPARTMENT.internalAudit),
  /** A student: nothing to do with the office. */
  divya: person(9, 'Divya', CAMPUS.aMain, DEPARTMENT.engineering),
  /** A student: nothing to do with the office. */
  sagar: person(10, 'Sagar', CAMPUS.aMain, DEPARTMENT.engineering),
  /** A student: nothing to do with the office. */
  arjun: person(11, 'Arjun', CAMPUS.aMain, DEPARTMENT.engineering),
  /** Faculty: nothing to do with the office. */
  drRao: person(12, 'Dr Rao', CAMPUS.aMain, DEPARTMENT.engineering),
  /** A visitor: in no department. */
  mrDas: person(13, 'Mr Das', CAMPUS.aMain, null),

  /** Test person: the same organisation, the other campus. */
  meena: person(101, 'Meena', CAMPUS.aCity, DEPARTMENT.cityOffice),
  /** Test person: the other organisation. */
  ravi: person(1, 'Ravi', CAMPUS.bNorth, DEPARTMENT.northOffice, '0b300000'),
  /** Test person: the other organisation, its second campus. */
  sunita: person(2, 'Sunita', CAMPUS.bSouth, DEPARTMENT.southOffice, '0b300000'),
} as const;

const stamps = { created_at: SEEDED_AT, updated_at: SEEDED_AT };

/**
 * Loads the rows above. Running it again changes nothing: a row that is there is set to the same values.
 * It never removes a row, so nothing that points at a person can be broken by loading the seeds again.
 *
 * Row-level security holds the owner of the tables too. So the rows of each organisation are written
 * inside that organisation's scope, one organisation after the other, the way a request would write them.
 */
export async function seedPeopleAndStructure(trx: Knex.Transaction): Promise<void> {
  const office = (table: string) => trx.withSchema(SCHEMA).table(table);
  const of = <T extends { orgId: string }>(orgId: string, all: Record<string, T>) =>
    Object.values(all).filter((each) => each.orgId === orgId);

  for (const orgId of Object.values(ORG)) {
    const campuses = of(orgId, CAMPUS);
    const first = campuses[0];
    if (first === undefined) continue;
    await setScope(trx, { orgId, campusId: first.id, campusScope: 'ALL', allowedCampuses: [] });

    await office('shadow_campuses')
      .insert(
        campuses.map((campus) => ({
          id: campus.id,
          org_id: campus.orgId,
          name: campus.name,
          ...stamps,
        })),
      )
      .onConflict('id')
      .merge();

    await office('shadow_departments')
      .insert(
        of(orgId, DEPARTMENT).map((each) => ({
          id: each.id,
          org_id: each.orgId,
          campus_id: each.campusId,
          name: each.name,
          ...stamps,
        })),
      )
      .onConflict('id')
      .merge();

    await office('shadow_users')
      .insert(
        of(orgId, PERSON).map((each) => ({
          id: each.id,
          org_id: each.orgId,
          campus_id: each.campusId,
          department_id: each.departmentId,
          display_name: each.name,
          ...stamps,
        })),
      )
      .onConflict('id')
      .merge();
  }
}
