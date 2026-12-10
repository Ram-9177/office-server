import type { Knex } from 'knex';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BUSINESS } from '../../src/db/seeds/businesses';
import { CAMPUS, DEPARTMENT, PERSON } from '../../src/db/seeds/people-and-structure';
import { resetDatabase } from '../../src/db/setup';
import { adminOfTestDb, appOfTestDb } from '../db/support';
import { column, no, office } from '../support/office';
import { clockAt } from '../support/passes';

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
const farah = () => as(PERSON.msFarah);
/** A person the admin added, as the pass sees them. */
const newcomer = (id: string) => ({
  ...PERSON.babu,
  id,
  orgId: CAMPUS.aMain.orgId,
  campusId: CAMPUS.aMain.id,
});

interface Made {
  id: string;
  name: string;
  login: { login: string; temporaryPassword: string } | null;
  roles: { assignmentId: string; role: string }[];
}

describe('POST /people: the admin adds a person, with a login and roles, in one step', () => {
  it('adds the person, gives the login once and every role; the person can then enter', async () => {
    const res = await farah().post('/people', {
      name: 'Lakshmi',
      email: 'Lakshmi@Office.in',
      departmentId: DEPARTMENT.internalAudit.id,
      login: 'lakshmi',
      roles: [
        { role: 'staff' },
        { role: 'records_owner', businessId: BUSINESS.family.id },
        { role: 'confidential_reader' },
      ],
    });
    const made = res.body as Made;

    expect(res.status).toBe(201);
    expect(made).toMatchObject({
      name: 'Lakshmi',
      email: 'lakshmi@office.in',
      department: { id: DEPARTMENT.internalAudit.id },
      leftAt: null,
      login: { login: 'lakshmi' },
    });
    expect(made.login?.temporaryPassword).toMatch(/.{8,}/);
    expect(made.roles.map((each) => each.role)).toEqual([
      'staff',
      'records_owner',
      'confidential_reader',
    ]);

    const me = await as(newcomer(made.id)).get('/me');
    expect(me.status).toBe(200);

    const card = await farah().get(`/people/${made.id}`);
    expect(card.body).toMatchObject({
      name: 'Lakshmi',
      login: { login: 'lakshmi' },
      department: { name: 'Internal Audit' },
    });
    expect((card.body as { roles: { live: boolean }[] }).roles).toHaveLength(3);
    expect(JSON.stringify(card.body)).not.toContain(made.login?.temporaryPassword ?? '-');

    const history = await farah().get(`/history?recordId=${made.id}`);
    expect(history.body).toMatchObject({ total: 1 });
    expect(JSON.stringify(history.body)).not.toContain(made.login?.temporaryPassword ?? '-');
  });

  it('a person can be added with no login and no role, and given both later', async () => {
    const made = (await farah().post('/people', { name: 'Gopal' })).body as Made;
    expect(made.login).toBeNull();
    expect((await as(newcomer(made.id)).get('/me')).status).toBe(403);

    const login = await farah().post('/logins', { userId: made.id, login: 'gopal' });
    const role = await farah().post('/roles', { userId: made.id, role: 'staff' });
    expect([login.status, role.status]).toEqual([201, 201]);
    expect((await as(newcomer(made.id)).get('/me')).status).toBe(200);
  });

  it('if any part is refused, nothing is written: no half-made person', async () => {
    const before = (await farah().get('/people?pageSize=100')).body as { total: number };
    const res = await farah().post('/people', {
      name: 'Half Made',
      login: 'halfmade',
      roles: [{ role: 'staff' }, { role: 'staff' }],
    });
    expect(no(res)[0]).toBe(409);
    expect(((await farah().get('/people?pageSize=100')).body as { total: number }).total).toBe(
      before.total,
    );
    expect(column(await farah().get('/people?q=Half'))).toEqual([]);
  });

  it('what is sent is checked, and a role without a login is refused', async () => {
    expect(no(await farah().post('/people', { name: 'x' }))[0]).toBe(400);
    expect(no(await farah().post('/people', { name: 'Ok Name', email: 'not-an-email' }))[0]).toBe(
      400,
    );
    expect(
      no(await farah().post('/people', { name: 'Ok Name', roles: [{ role: 'staff' }] })),
    ).toEqual([
      400,
      'INVALID_INPUT',
      'Give an email or a login name too: a role is of no use without a way to sign in.',
    ]);
    expect(
      no(
        await farah().post('/people', {
          name: 'Ok Name',
          departmentId: DEPARTMENT.northOffice.id,
        }),
      ),
    ).toEqual([404, 'NOT_FOUND', 'There is no such department.']);
    expect(no(await farah().post('/people', { name: 'Ok Name', login: 'lakshmi' }))[1]).toBe(
      'NAME_TAKEN',
    );
  });

  it('two people of one office never share an email', async () => {
    await farah().post('/people', { name: 'First', email: 'same@office.in' });
    expect(no(await farah().post('/people', { name: 'Second', email: 'SAME@office.in' }))).toEqual([
      409,
      'EMAIL_TAKEN',
      'Someone in this office already has that email.',
    ]);
  });

  it('only the admin adds people: records owner, staff and Chairman are refused', async () => {
    for (const person of [PERSON.anand, PERSON.babu, PERSON.drIyer]) {
      expect((await as(person).post('/people', { name: 'Someone' })).status).toBe(403);
    }
  });
});

describe('PATCH /people/:id, leave and return: the admin keeps people up to date', () => {
  it('changes name, email and department, with the old and new in the history', async () => {
    const made = (await farah().post('/people', { name: 'Ramesh' })).body as Made;
    const res = await farah().patch(`/people/${made.id}`, {
      name: 'Ramesh K',
      email: 'ramesh@office.in',
      departmentId: DEPARTMENT.internalAudit.id,
    });
    expect(res.body).toMatchObject({ name: 'Ramesh K', email: 'ramesh@office.in' });
    const history = (await farah().get(`/history?recordId=${made.id}`)).body as {
      rows: { change: { before?: { name: string } } }[];
    };
    expect(history.rows.some((row) => row.change.before?.name === 'Ramesh')).toBe(true);
    expect((await as(PERSON.anand).patch(`/people/${made.id}`, { name: 'No' })).status).toBe(403);
  });

  it('the history of a change names only what changed', async () => {
    const made = (await farah().post('/people', { name: 'Lakshmi' })).body as Made;
    expect(
      (await farah().patch(`/people/${made.id}`, { email: 'lakshmi.k@office.in' })).status,
    ).toBe(200);
    const history = (await farah().get(`/history?recordId=${made.id}`)).body as {
      rows: { change: { before?: Record<string, unknown>; after?: Record<string, unknown> } }[];
    };
    const changed = history.rows.find((row) => row.change.before !== undefined);
    expect(changed?.change).toEqual({
      before: { email: null },
      after: { email: 'lakshmi.k@office.in' },
    });
  });

  it('marking someone as left ends every role and switches off the login; they cannot enter', async () => {
    const made = (
      await farah().post('/people', {
        name: 'Leaving Soon',
        login: 'leaving',
        roles: [
          { role: 'staff' },
          {
            role: 'records_owner',
            startsAt: new Date(clock.now().getTime() + 86_400_000).toISOString(),
          },
        ],
      })
    ).body as Made;
    expect((await as(newcomer(made.id)).get('/me')).status).toBe(200);

    const res = await farah().post(`/people/${made.id}/leave`);
    expect(res.body).toMatchObject({ leftAt: expect.any(String) as string });

    const card = (await farah().get(`/people/${made.id}`)).body as {
      login: { off: boolean };
      roles: { live: boolean; endsAt: string | null }[];
    };
    expect(card.login.off).toBe(true);
    expect(card.roles.every((each) => !each.live && each.endsAt !== null)).toBe(true);
    expect((await as(newcomer(made.id)).get('/me')).status).toBe(403);

    expect(no(await farah().post('/roles', { userId: made.id, role: 'staff' }))[1]).toBe(
      'HAS_LEFT',
    );
    const loginId = (card as unknown as { login: { id: string } }).login.id;
    expect(no(await farah().post(`/logins/${loginId}/switch`, { on: true }))[1]).toBe('HAS_LEFT');
    expect(column(await farah().get('/people?show=here&pageSize=100'))).not.toContain(
      'Leaving Soon',
    );
    expect(column(await farah().get('/people?pageSize=100'))).toContain('Leaving Soon');

    expect((await farah().post(`/people/${made.id}/return`)).body).toMatchObject({ leftAt: null });
    expect((await farah().post('/roles', { userId: made.id, role: 'staff' })).status).toBe(201);
  });

  it('the admin cannot mark themselves as left; another admin can be', async () => {
    expect(no(await farah().post(`/people/${PERSON.msFarah.id}/leave`))[1]).toBe('OWN_WORK');
    const other = (
      await farah().post('/people', {
        name: 'Second Admin',
        login: 'admin2',
        roles: [{ role: 'admin' }],
      })
    ).body as Made;
    expect((await farah().post(`/people/${other.id}/leave`)).status).toBe(200);
    expect((await farah().get('/me')).status).toBe(200);
  });

  it('a person of another office is "no such person"', async () => {
    expect(no(await farah().get(`/people/${PERSON.meena.id}`))).toEqual([
      404,
      'NOT_FOUND',
      'There is no such person in this office.',
    ]);
    expect(no(await farah().post(`/people/${PERSON.ravi.id}/leave`))[0]).toBe(404);
  });
});
