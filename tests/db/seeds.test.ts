import type { Knex } from 'knex';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  CAMPUS,
  DEPARTMENT,
  PERSON,
  SEEDED_AT,
  ORG,
} from '../../src/db/seeds/people-and-structure';
import { seedDatabase } from '../../src/db/setup';
import { adminOfTestDb, rows, stateOf, superuserOfTestDb } from './support';

// `admin` loads the seeds, as `db:seed` does. `root` is PostgreSQL's first login: only it can read every
// row at once, and change one by hand, since row-level security holds the owner of the tables too.
let admin: Knex;
let root: Knex;
beforeAll(() => {
  admin = adminOfTestDb();
  root = superuserOfTestDb();
});
afterAll(async () => {
  await admin.destroy();
  await root.destroy();
});

/** The example people of the Office BRD v3, section 1, in its order. */
const EXAMPLE_PEOPLE = [
  'Anand',
  'Babu',
  'Kiran',
  'Anil',
  'Suresh',
  'Mohan',
  'Dr Iyer',
  'Ms Farah',
  'Divya',
  'Sagar',
  'Arjun',
  'Dr Rao',
  'Mr Das',
];

describe('the made-up data', () => {
  it('holds two organisations, each with two campuses', async () => {
    const campuses = await rows<{ org_id: string; name: string }>(
      root,
      'select org_id, name from office.shadow_campuses order by org_id, name',
    );

    expect(campuses).toEqual([
      { org_id: ORG.a, name: 'City Office' },
      { org_id: ORG.a, name: 'Head Office' },
      { org_id: ORG.b, name: 'North Office' },
      { org_id: ORG.b, name: 'South Office' },
    ]);
  });

  it('holds the thirteen example people of the BRD, at the main campus of the first organisation', async () => {
    const people = await rows<{ display_name: string }>(
      root,
      'select display_name from office.shadow_users where org_id = ? and campus_id = ? order by id',
      [ORG.a, CAMPUS.aMain.id],
    );

    expect(people.map((person) => person.display_name)).toEqual(EXAMPLE_PEOPLE);
  });

  it('holds test people at the other campus and at the other organisation, to prove who sees what', async () => {
    const others = await rows<{ display_name: string; campus: string }>(
      root,
      `select u.display_name, c.name as campus
         from office.shadow_users u join office.shadow_campuses c on c.id = u.campus_id
        where u.campus_id <> ? order by c.name`,
      [CAMPUS.aMain.id],
    );

    expect(others.map((person) => person.campus)).toEqual([
      'City Office',
      'North Office',
      'South Office',
    ]);
    for (const person of others) {
      expect(EXAMPLE_PEOPLE).not.toContain(person.display_name);
    }
  });

  it('puts the office and project people in their departments, and leaves a consultant and a visitor without one', async () => {
    const people = await rows<{ display_name: string; department: string | null }>(
      root,
      `select u.display_name, d.name as department
         from office.shadow_users u left join office.shadow_departments d on d.id = u.department_id
        where u.campus_id = ?`,
      [CAMPUS.aMain.id],
    );
    const departmentOf = Object.fromEntries(
      people.map((person) => [person.display_name, person.department]),
    );

    expect(departmentOf.Anand).toBe('Secretariat');
    expect(departmentOf.Babu).toBe('Secretariat');
    expect(departmentOf.Kiran).toBe('Projects');
    expect(departmentOf.Anil).toBe('Projects');
    expect(departmentOf.Mohan).toBe('Accounts');
    expect(departmentOf['Ms Farah']).toBe('Internal Audit');
    expect(departmentOf.Suresh).toBeNull();
    expect(departmentOf['Mr Das']).toBeNull();
  });

  it('is the same on every machine: fixed ids and one fixed time', async () => {
    const anand = await rows<{ id: string; created_at: Date; updated_at: Date }>(
      root,
      'select id, created_at, updated_at from office.shadow_users where display_name = ?',
      ['Anand'],
    );

    expect(anand).toEqual([
      { id: PERSON.anand.id, created_at: new Date(SEEDED_AT), updated_at: new Date(SEEDED_AT) },
    ]);
  });

  it('gives every row an id of its own', async () => {
    const ids = (
      await rows<{ id: string }>(
        root,
        `select id from office.shadow_campuses union all select id from office.shadow_departments
         union all select id from office.shadow_users`,
      )
    ).map((row) => row.id);

    expect(new Set(ids).size).toBe(ids.length);
  });

  it('loading it again puts back every row that was changed by hand', async () => {
    const clean = await stateOf(root);
    const change = (table: string, column: string, id: string) =>
      root.raw(`update office.?? set ?? = 'Changed by hand' where id = ?`, [table, column, id]);
    await change('shadow_users', 'display_name', PERSON.anand.id);
    await change('shadow_departments', 'name', DEPARTMENT.projects.id);
    await change('shadow_campuses', 'name', CAMPUS.aCity.id);

    await seedDatabase(admin);

    expect(await stateOf(root)).toEqual(clean);
  });

  it('loading it again adds nothing and changes nothing', async () => {
    const before = await stateOf(root);

    await seedDatabase(admin);

    expect(await stateOf(root)).toEqual(before);
    expect(before.rows.shadow_users?.length).toBe(EXAMPLE_PEOPLE.length + 3);
  });
});
