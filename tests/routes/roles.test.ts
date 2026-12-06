import type { Knex } from 'knex';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BUSINESS } from '../../src/db/seeds/businesses';
import { PERSON } from '../../src/db/seeds/people-and-structure';
import { SEEDED_ROLES } from '../../src/db/seeds/roles';
import { resetDatabase } from '../../src/db/setup';
import { adminOfTestDb, appOfTestDb } from '../db/support';
import { column, no, office } from '../support/office';
import { clockAt, NOW } from '../support/passes';

let admin: Knex;
let db: Knex;
beforeAll(async () => {
  admin = adminOfTestDb();
  db = appOfTestDb();
  await resetDatabase(admin);
});
afterAll(async () => {
  await Promise.all([admin.destroy(), db.destroy()]);
});

type Person = Parameters<ReturnType<typeof office>['as']>[0];
const clock = clockAt();
const as = (person: Person) => office(db, { clock }).as(person, clock.now());
const give = (to: Person, role: string, more: object = {}, by: Person = PERSON.msFarah) =>
  as(by).post('/roles', { userId: to.id, role, ...more });

describe('GET /people and GET /roles: who is in the office, and who holds what', () => {
  it('the people of this office to pick from, by name, with a search; nobody from another office', async () => {
    const all = await as(PERSON.msFarah).get('/people?pageSize=100');
    const found = await as(PERSON.msFarah).get('/people?q=an');

    expect(all.body).toMatchObject({ total: 13 });
    expect(column(all)).not.toContain('Meena');
    expect(column(found)).toEqual(['Anand', 'Anil', 'Kiran', 'Mohan']);
    expect(column(await as(PERSON.msFarah).get('/people?q=%25'))).toEqual([]);
  });

  it('the roles held now, each with its person, its name to read and the Business it names', async () => {
    const res = await as(PERSON.anand).get('/roles?pageSize=100');
    const list = (res.body as { rows: { name: string; label: string; business: object | null }[] })
      .rows;

    expect(res.status).toBe(200);
    expect(list.map((row) => `${row.name}: ${row.label}`)).toEqual([
      'Anand: Records owner',
      'Anand: Records owner',
      'Babu: Office staff',
      'Babu: Confidential room',
      'Dr Iyer: Chairman',
      'Kiran: Office staff',
      'Ms Farah: Admin',
      'Suresh: Office staff',
    ]);
    expect(list.find((row) => row.name === 'Kiran')?.business).toEqual({
      id: BUSINESS.family.id,
      code: 'FH',
      name: 'Family Holdings',
    });
    expect((res.body as { roles: object[] }).roles).toContainEqual({
      role: 'records_owner',
      label: 'Records owner',
    });
  });

  it('office staff and the Chairman see who holds what (Sri, 6 Dec); someone with no role does not', async () => {
    for (const person of [PERSON.babu, PERSON.drIyer]) {
      expect((await as(person).get('/roles')).status).toBe(200);
      expect((await as(person).get('/people')).status).toBe(200);
    }
    expect((await as(PERSON.anil).get('/roles')).status).toBe(403);
  });
});

describe('POST /roles: only the admin gives a role', () => {
  it('a person with no role cannot enter; once given one, they can, and the giving is in the history', async () => {
    expect((await as(PERSON.anil).get('/businesses')).status).toBe(403);

    const res = await give(PERSON.anil, 'staff');
    const made = res.body as { assignmentId: string };

    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      userId: PERSON.anil.id,
      name: 'Anil',
      role: 'staff',
      label: 'Office staff',
      business: null,
      live: true,
    });
    expect((await as(PERSON.anil).get('/businesses')).status).toBe(200);
    const history = await as(PERSON.msFarah).get(`/history?recordId=${made.assignmentId}`);
    expect((history.body as { rows: object[] }).rows).toMatchObject([
      {
        actor: { name: 'Ms Farah' },
        role: 'Admin',
        act: 'office.role.give',
        recordType: 'role',
        change: { after: { userId: PERSON.anil.id, role: 'staff', businessId: null } },
      },
    ]);
  });

  it('naming a person for a limited Business lets them in, and only there', async () => {
    expect(column(await as(PERSON.babu).get('/businesses'))).not.toContain('Family Holdings');

    const res = await give(PERSON.babu, 'staff', { businessId: BUSINESS.family.id });

    expect(res.body).toMatchObject({ business: { code: 'FH', name: 'Family Holdings' } });
    expect(column(await as(PERSON.babu).get('/businesses'))).toContain('Family Holdings');
    expect((await as(PERSON.babu).get(`/businesses/${BUSINESS.family.id}/matters`)).status).toBe(
      200,
    );
  });

  it('the same role twice for the same place is refused, by name', async () => {
    expect(no(await give(PERSON.suresh, 'staff'))).toEqual([
      409,
      'ALREADY_EXISTS',
      'Suresh already holds this role.',
    ]);
    expect(no(await give(PERSON.kiran, 'staff', { businessId: BUSINESS.family.id }))).toEqual([
      409,
      'ALREADY_EXISTS',
      'Kiran already holds this role for Family Holdings.',
    ]);
  });

  it('nobody gives a role to themselves, and nobody but the admin gives one at all', async () => {
    expect(no(await give(PERSON.msFarah, 'staff'))).toEqual([
      403,
      'OWN_WORK',
      'You cannot give a role to yourself. Another admin must give it.',
    ]);
    expect((await give(PERSON.mohan, 'staff', {}, PERSON.anand)).status).toBe(403);
    expect((await give(PERSON.mohan, 'staff', {}, PERSON.babu)).status).toBe(403);
    expect((await as(PERSON.mohan).get('/businesses')).status).toBe(403);
  });

  it('what is sent is checked: the role, the person, the Business and the dates', async () => {
    expect(no(await give(PERSON.mohan, 'owner'))).toEqual([
      400,
      'INVALID_INPUT',
      'Pick a role from the list.',
    ]);
    expect(no(await give(PERSON.meena, 'staff'))).toEqual([
      404,
      'NOT_FOUND',
      'There is no such person in this office.',
    ]);
    expect(no(await give(PERSON.mohan, 'staff', { businessId: BUSINESS.cityTrust.id }))).toEqual([
      404,
      'NOT_FOUND',
      'There is no such Business.',
    ]);
    expect(no(await give(PERSON.mohan, 'staff', { endsAt: '2026-11-10T10:00:00+05:30' }))).toEqual([
      400,
      'INVALID_INPUT',
      'The role must end after it starts.',
    ]);
    expect(no(await give(PERSON.mohan, 'staff', { startsAt: 'tomorrow' }))[2]).toBe(
      'Give the moment the role starts as a date and a time.',
    );
  });

  it('a role with dates works only between them, by the office clock', async () => {
    const res = await give(PERSON.mohan, 'staff', {
      startsAt: '2026-11-12T09:00:00+05:30',
      endsAt: '2026-11-13T09:00:00+05:30',
    });
    expect(res.body).toMatchObject({ live: false });

    expect((await as(PERSON.mohan).get('/businesses')).status).toBe(403);
    clock.set(new Date('2026-11-12T09:00:00+05:30'));
    expect((await as(PERSON.mohan).get('/businesses')).status).toBe(200);
    clock.set(new Date('2026-11-13T09:00:00+05:30'));
    expect(no(await as(PERSON.mohan).get('/businesses'))[1]).toBe('ROLE_ENDED');
    clock.set(NOW);
  });
});

describe('POST /roles/:id/end: a person who leaves loses access the same day', () => {
  it('ends the role from that moment; pressed twice it is done once', async () => {
    const assignment = SEEDED_ROLES[3].id;
    expect((await as(PERSON.suresh).get('/businesses')).status).toBe(200);

    const res = await as(PERSON.msFarah).post(`/roles/${assignment}/end`);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ assignmentId: assignment, endsAt: NOW.toISOString() });
    expect(no(await as(PERSON.suresh).get('/businesses'))).toEqual([
      403,
      'ROLE_ENDED',
      'Your role for this has ended, so this was not saved. If that is wrong, ask the person who gives the roles.',
    ]);
    expect((await as(PERSON.msFarah).post(`/roles/${assignment}/end`)).status).toBe(200);
    expect((await as(PERSON.msFarah).get(`/history?recordId=${assignment}`)).body).toMatchObject({
      total: 1,
    });
    expect(column(await as(PERSON.msFarah).get('/roles?pageSize=100'))).not.toContain('Suresh');
    expect(column(await as(PERSON.msFarah).get('/roles?show=all&pageSize=100'))).toContain(
      'Suresh',
    );
  });

  it('only the admin ends one; a role of another office is "no such role"', async () => {
    expect((await as(PERSON.anand).post(`/roles/${SEEDED_ROLES[1].id}/end`)).status).toBe(403);
    expect(no(await as(PERSON.msFarah).post(`/roles/${SEEDED_ROLES[6].id}/end`))).toEqual([
      404,
      'NOT_FOUND',
      'There is no such role.',
    ]);
  });

  it('the office is never left without someone who can give roles', async () => {
    const hers = SEEDED_ROLES[5].id;

    expect(no(await as(PERSON.msFarah).post(`/roles/${hers}/end`))).toEqual([
      409,
      'LAST_ADMIN',
      'This is the last role in the office that can give roles. Give it to someone else first.',
    ]);
    // With a second admin in the office, the first can go.
    expect((await give(PERSON.divya, 'admin')).status).toBe(201);
    expect((await as(PERSON.msFarah).post(`/roles/${hers}/end`)).status).toBe(200);
    expect((await as(PERSON.msFarah).get('/roles')).status).toBe(403);
    expect((await as(PERSON.divya).get('/roles')).status).toBe(200);
  });
});
