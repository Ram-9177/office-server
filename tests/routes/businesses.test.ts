import type { Knex } from 'knex';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { inScope } from '../../src/db/scope';
import { BUSINESS } from '../../src/db/seeds/businesses';
import { PERSON } from '../../src/db/seeds/people-and-structure';
import { resetDatabase } from '../../src/db/setup';
import { adminOfTestDb, appOfTestDb, refusal, scopeOf, superuserOfTestDb } from '../db/support';
import { column, no, office } from '../support/office';

let admin: Knex;
let db: Knex;
let root: Knex;
beforeAll(async () => {
  admin = adminOfTestDb();
  db = appOfTestDb();
  root = superuserOfTestDb();
  await resetDatabase(admin);
});
afterAll(async () => {
  await Promise.all([admin.destroy(), db.destroy(), root.destroy()]);
});

const as = (person: Parameters<ReturnType<typeof office>['as']>[0]) => office(db).as(person);
const OPEN_ONES = ["Chairman's Office", 'Sunrise Educational Trust', 'Sunrise University'];

describe('GET /businesses: the Businesses a person may see', () => {
  it('office staff see every Business of their office that is open to the whole office, by name', async () => {
    const res = await as(PERSON.babu).get('/businesses');

    expect(res.status).toBe(200);
    expect(column(res)).toEqual(OPEN_ONES);
    expect(res.body).toMatchObject({ page: 1, pageSize: 20, total: 3 });
    expect((res.body as { rows: object[] }).rows[2]).toEqual({
      id: BUSINESS.uni.id,
      code: 'SRU',
      name: 'Sunrise University',
      kind: 'institution',
      limited: false,
      state: 'open',
      closedAt: null,
      closedReason: null,
      mayEnter: true,
    });
  });

  it('a limited Business shows only to the people named for it, and to the Chairman', async () => {
    expect(column(await as(PERSON.suresh).get('/businesses'))).toEqual(OPEN_ONES);
    // Kiran's only role names the limited Business: it is all he sees.
    expect(column(await as(PERSON.kiran).get('/businesses'))).toEqual(['Family Holdings']);
    expect(column(await as(PERSON.drIyer).get('/businesses'))).toEqual([
      "Chairman's Office",
      'Family Holdings',
      ...OPEN_ONES.slice(1),
    ]);
  });

  it('the keepers of the list see every name; what is filed under a limited one stays shut to the admin', async () => {
    const admins = await as(PERSON.msFarah).get('/businesses');
    const owners = await as(PERSON.anand).get('/businesses');

    expect(column(admins)).toHaveLength(4);
    // Walk, 10 Dec: the admin keeps the list and never reads what is filed, so she may enter none.
    expect(column<boolean>(admins, 'mayEnter')).toEqual([false, false, false, false]);
    expect((await as(PERSON.msFarah).get(`/businesses/${BUSINESS.trust.id}/matters`)).status).toBe(
      403,
    );
    // Anand is named for it as well.
    expect(column<boolean>(owners, 'mayEnter')).toEqual([true, true, true, true]);
  });

  it('nobody sees another office or another organisation; a person with no role is refused', async () => {
    expect(column(await as(PERSON.meena).get('/businesses'))).toEqual(['City Charitable Trust']);
    expect(column(await as(PERSON.ravi).get('/businesses'))).toEqual(['North Public School']);
    expect(no(await as(PERSON.anil).get('/businesses'))).toEqual([
      403,
      'NOT_ALLOWED',
      'You are not allowed to do this. If you think you should be, ask the person who gives the roles.',
    ]);
  });

  it('is paged, and takes no filter it does not offer', async () => {
    const second = await as(PERSON.drIyer).get('/businesses?page=2&pageSize=3');

    expect(column(second)).toEqual(['Sunrise University']);
    expect(second.body).toMatchObject({ page: 2, pageSize: 3, total: 4 });
    expect((await as(PERSON.babu).get('/businesses?limited=true')).status).toBe(400);
    expect((await as(PERSON.babu).get('/businesses?pageSize=500')).status).toBe(400);
  });
});

describe('POST /businesses: creating a Business is a controlled step', () => {
  it('the records owner creates one; it starts with its first Matter, General, and is in the history', async () => {
    const res = await as(PERSON.anand).post('/businesses', {
      code: 'gfh',
      name: '  Greenfield   Hospitals ',
      kind: 'company',
    });
    const made = res.body as { id: string; generalMatterId: string };

    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      code: 'GFH',
      name: 'Greenfield Hospitals',
      kind: 'company',
      limited: false,
      state: 'open',
      mayEnter: true,
    });
    const matters = await as(PERSON.babu).get(`/businesses/${made.id}/matters`);
    expect((matters.body as { rows: object[] }).rows).toEqual([
      {
        id: made.generalMatterId,
        businessId: made.id,
        title: 'General',
        kind: 'standing',
        state: 'open',
        closedAt: null,
        closedReason: null,
        mergedInto: null,
      },
    ]);
    const history = await as(PERSON.anand).get(`/history?recordId=${made.id}`);
    expect((history.body as { rows: object[] }).rows).toMatchObject([
      {
        actor: { id: PERSON.anand.id, name: 'Anand' },
        role: 'Records owner',
        act: 'office.business.manage',
        recordType: 'business',
        business: null,
        change: { after: { code: 'GFH', name: 'Greenfield Hospitals' } },
      },
    ]);
  });

  it('the admin creates one too, limited from the start: she sees its name and cannot enter it', async () => {
    const res = await as(PERSON.msFarah).post('/businesses', {
      code: 'PVT',
      name: 'Private Estate',
      kind: 'trust',
      limited: true,
    });

    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ code: 'PVT', limited: true, mayEnter: false });
    expect(column(await as(PERSON.babu).get('/businesses'))).not.toContain('Private Estate');
  });

  it('a code or a name that is already there is refused, by naming the Business that has it', async () => {
    const twice =
      'Sunrise University (SRU) already exists. Open it instead of creating a second one.';

    expect(
      no(await as(PERSON.anand).post('/businesses', { code: 'SRU', name: 'Other', kind: 'trust' })),
    ).toEqual([409, 'ALREADY_EXISTS', twice]);
    expect(
      no(
        await as(PERSON.anand).post('/businesses', {
          code: 'SU2',
          name: 'sunrise  UNIVERSITY',
          kind: 'trust',
        }),
      ),
    ).toEqual([409, 'ALREADY_EXISTS', twice]);
    // The same code in another office is another Business: nothing of it shows here.
    expect(
      (await as(PERSON.meena).post('/businesses', { code: 'SRU', name: 'City SRU', kind: 'trust' }))
        .status,
    ).toBe(201);
    expect(column(await as(PERSON.anand).get('/businesses'))).not.toContain('City SRU');
  });

  it('what is sent is checked, with a sentence a person reads', async () => {
    const send = (body: object) => as(PERSON.anand).post('/businesses', body);
    const ok = { code: 'NEW', name: 'New One', kind: 'company' };

    expect(no(await send({ ...ok, code: 'N' }))).toEqual([
      400,
      'INVALID_INPUT',
      'The short code needs 2 to 6 letters or digits.',
    ]);
    expect(no(await send({ ...ok, code: 'TOO-LONG' }))[2]).toBe(
      'The short code needs 2 to 6 letters or digits.',
    );
    expect(no(await send({ ...ok, name: '   ' }))[2]).toBe('Give the Business a name.');
    expect(no(await send({ ...ok, kind: 'shop' }))[2]).toBe(
      'Pick what kind of Business it is from the list.',
    );
    expect((await send({ ...ok, owner: 'me' })).status).toBe(400);
  });

  it('everyone but the admin creates one (Sri, 6 Dec); only the admin creates a limited one', async () => {
    // A role for one Business only, or no role, creates nothing for the office.
    for (const person of [PERSON.kiran, PERSON.anil]) {
      const body = { code: 'XX', name: 'Not Mine', kind: 'company' };
      expect((await as(person).post('/businesses', body)).status, person.name).toBe(403);
    }
    expect(
      no(
        await as(PERSON.babu).post('/businesses', {
          code: 'XL',
          name: 'Hidden One',
          kind: 'company',
          limited: true,
        }),
      ),
    ).toEqual([
      403,
      'ONLY_THE_ADMIN_LIMITS',
      'Only the admin limits a Business to named people, or opens one to the whole office. Ask the admin.',
    ]);
    const made = await as(PERSON.babu).post('/businesses', {
      code: 'BB',
      name: "Babu's Business",
      kind: 'company',
    });
    expect(made.status).toBe(201);
    expect(column(await as(PERSON.drIyer).get('/businesses'))).toContain("Babu's Business");
    expect(
      (
        await as(PERSON.drIyer).post('/businesses', {
          code: 'DI',
          name: 'Iyer Desk',
          kind: 'office',
        })
      ).status,
    ).toBe(201);
    for (const code of ['BB', 'DI']) {
      const rows = (await as(PERSON.anand).get('/businesses?pageSize=50')).body as {
        rows: { id: string; code: string }[];
      };
      const id = rows.rows.find((r) => r.code === code)?.id;
      await as(PERSON.anand).post(`/businesses/${id}/close`, { reason: 'Made by a test' });
    }
  });
});

describe('PATCH /businesses/:id: the name can change, the short code never', () => {
  it('renames, and keeps what it was in the history', async () => {
    const res = await as(PERSON.anand).patch(`/businesses/${BUSINESS.trust.id}`, {
      name: 'Sunrise Education Trust',
    });

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ code: 'SET', name: 'Sunrise Education Trust' });
    const history = await as(PERSON.anand).get(`/history?recordId=${BUSINESS.trust.id}`);
    expect((history.body as { rows: { change: object }[] }).rows[0]?.change).toEqual({
      before: { name: 'Sunrise Educational Trust' },
      after: { name: 'Sunrise Education Trust' },
    });
    // The same name again changes nothing, and writes nothing.
    await as(PERSON.anand).patch(`/businesses/${BUSINESS.trust.id}`, {
      name: 'Sunrise Education Trust',
    });
    expect(
      (await as(PERSON.anand).get(`/history?recordId=${BUSINESS.trust.id}`)).body,
    ).toMatchObject({ total: 1 });
    await as(PERSON.anand).patch(`/businesses/${BUSINESS.trust.id}`, {
      name: 'Sunrise Educational Trust',
    });
  });

  it('refuses a new code, from the screen and in the database itself', async () => {
    expect(
      (await as(PERSON.anand).patch(`/businesses/${BUSINESS.trust.id}`, { code: 'SET2' })).status,
    ).toBe(400);
    expect(
      await refusal(() =>
        inScope(db, scopeOf(PERSON.anand), (trx) =>
          trx.raw(`update office.businesses set code = 'ZZZ' where id = ?`, [BUSINESS.trust.id]),
        ),
      ),
    ).toMatch(/The short code of a Business never changes/);
    expect(await refusal(() => root.raw(`update office.businesses set code = 'ZZZ'`))).toMatch(
      /never changes/,
    );
  });

  it('refuses a name another Business has, and a change by someone who does not keep the list', async () => {
    expect(
      no(
        await as(PERSON.anand).patch(`/businesses/${BUSINESS.trust.id}`, {
          name: 'Sunrise University',
        }),
      ),
    ).toEqual([
      409,
      'ALREADY_EXISTS',
      'Sunrise University (SRU) already exists. Open it instead of creating a second one.',
    ]);
    // Office staff rename too (Sri, 6 Dec); who it is open to stays the admin's.
    expect(
      (await as(PERSON.babu).patch(`/businesses/${BUSINESS.trust.id}`, { name: 'Mine' })).status,
    ).toBe(200);
    expect(
      (
        await as(PERSON.babu).patch(`/businesses/${BUSINESS.trust.id}`, {
          name: 'Sunrise Educational Trust',
        })
      ).status,
    ).toBe(200);
    expect(
      no(await as(PERSON.anand).patch(`/businesses/${BUSINESS.trust.id}`, { limited: true }))[1],
    ).toBe('ONLY_THE_ADMIN_LIMITS');
    // A limited Business he is not named for is no such Business to him, even by its id.
    expect(
      no(await as(PERSON.babu).patch(`/businesses/${BUSINESS.family.id}`, { name: 'Ours' }))[0],
    ).toBe(404);
    expect((await as(PERSON.anand).patch(`/businesses/${BUSINESS.trust.id}`, {})).status).toBe(400);
    expect(
      (await as(PERSON.ravi).patch(`/businesses/${BUSINESS.trust.id}`, { name: 'Theirs' })).status,
    ).toBe(404);
  });

  it('limiting a Business hides it at once from everyone who is not named, and opening it shows it again', async () => {
    const limit = (limited: boolean) =>
      as(PERSON.msFarah).patch(`/businesses/${BUSINESS.trust.id}`, { limited });

    expect((await limit(true)).body).toMatchObject({ limited: true, mayEnter: false });
    expect(column(await as(PERSON.babu).get('/businesses'))).not.toContain(
      'Sunrise Educational Trust',
    );
    expect(no(await as(PERSON.babu).get(`/businesses/${BUSINESS.trust.id}/matters`))).toEqual([
      404,
      'NOT_FOUND',
      'There is no such Business.',
    ]);
    expect((await as(PERSON.drIyer).get(`/businesses/${BUSINESS.trust.id}/matters`)).status).toBe(
      200,
    );

    expect((await limit(false)).body).toMatchObject({ limited: false, mayEnter: false });
    expect(column(await as(PERSON.babu).get('/businesses'))).toContain('Sunrise Educational Trust');
  });
});

describe('closing a Business: closed, never deleted', () => {
  const close = (person = PERSON.anand, reason: unknown = 'The trust was wound up in 2026') =>
    as(person).post(`/businesses/${BUSINESS.trust.id}/close`, { reason });

  it('needs a reason; nobody closes a limited Business they are not named for', async () => {
    expect(no(await close(PERSON.anand, ' '))).toEqual([
      400,
      'INVALID_INPUT',
      'Say in a few words why the Business is being closed.',
    ]);
    expect((await close(PERSON.anil)).status).toBe(403);
    expect(
      no(
        await as(PERSON.babu).post(`/businesses/${BUSINESS.family.id}/close`, {
          reason: 'Not mine to close',
        }),
      )[0],
    ).toBe(404);
  });

  it('a closed Business leaves the pick list, keeps its Matters to read, and takes nothing new', async () => {
    const res = await close();

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      state: 'closed',
      closedReason: 'The trust was wound up in 2026',
    });
    expect(column(await as(PERSON.babu).get('/businesses'))).not.toContain(
      'Sunrise Educational Trust',
    );
    // The two closed by the test of who creates one are there too.
    expect(column(await as(PERSON.babu).get('/businesses?state=closed'))).toEqual([
      "Babu's Business",
      'Iyer Desk',
      'Sunrise Educational Trust',
    ]);
    expect(column(await as(PERSON.babu).get('/businesses?state=all'))).toContain(
      'Sunrise Educational Trust',
    );
    expect((await as(PERSON.babu).get(`/businesses/${BUSINESS.trust.id}/matters`)).status).toBe(
      200,
    );
    expect(
      no(
        await as(PERSON.babu).post(`/businesses/${BUSINESS.trust.id}/matters`, {
          title: 'A late file',
        }),
      ),
    ).toEqual([
      409,
      'BUSINESS_CLOSED',
      'Sunrise Educational Trust is closed, so nothing new can be filed under it. Ask the records owner to reopen it.',
    ]);
  });

  it('closing it again changes nothing; reopening brings it back, and both are in the history once', async () => {
    expect((await close()).body).toMatchObject({ state: 'closed' });
    const opened = await as(PERSON.anand).post(`/businesses/${BUSINESS.trust.id}/reopen`);

    expect(opened.body).toMatchObject({ state: 'open', closedAt: null, closedReason: null });
    expect((await as(PERSON.anand).post(`/businesses/${BUSINESS.trust.id}/reopen`)).status).toBe(
      200,
    );
    const history = await as(PERSON.anand).get(
      `/history?recordId=${BUSINESS.trust.id}&pageSize=100`,
    );
    const states = (history.body as { rows: { change: { after: { state?: string } } }[] }).rows
      .map((row) => row.change.after.state)
      .filter(Boolean);
    expect(states).toEqual(['open', 'closed']);
  });

  it('there is no way to delete one: no route, and no right in the database', async () => {
    expect((await as(PERSON.anand).delete(`/businesses/${BUSINESS.trust.id}`)).status).toBe(404);
    expect(
      await refusal(() =>
        inScope(db, scopeOf(PERSON.anand), (trx) => trx.raw('delete from office.businesses')),
      ),
    ).toMatch(/permission denied/);
    expect(
      await refusal(() =>
        inScope(db, scopeOf(PERSON.anand), (trx) => trx.raw('delete from office.matters')),
      ),
    ).toMatch(/permission denied/);
  });
});
