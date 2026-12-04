import type { Express } from 'express';
import type { Knex } from 'knex';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PERSON } from '../../src/db/seeds/people-and-structure';
import { resetDatabase } from '../../src/db/setup';
import { adminOfTestDb, appOfTestDb, rows, superuserOfTestDb } from '../db/support';
import { realApp } from '../support/app';
import { clockAt, passFor } from '../support/passes';
import { CATALOGUE, makeRequestsTable, ROUTES } from '../support/requests-feature';
import { giveRole, makeBusiness, BUSINESS } from '../support/roles';

let admin: Knex;
let db: Knex;
let root: Knex;
const reported: unknown[] = [];
const clock = clockAt();
const at = (time: string) => new Date(`2026-11-11T${time}:00+05:30`);

/** The assignments the tests pick by name. */
const role: Record<string, string> = {};

beforeAll(async () => {
  admin = adminOfTestDb();
  db = appOfTestDb();
  root = superuserOfTestDb();
  // History can never be emptied, so this file starts from a database made again.
  await resetDatabase(admin);
  await makeRequestsTable(admin);

  const main = { businessId: BUSINESS.uni.id };
  role.anand = await giveRole(root, PERSON.anand, 'manager', main);
  role.babu = await giveRole(root, PERSON.babu, 'cook', main);
  role.kiranCook = await giveRole(root, PERSON.kiran, 'cook', main);
  role.kiranManager = await giveRole(root, PERSON.kiran, 'manager', main);
  role.anil = await giveRole(root, PERSON.anil, 'approver', main);
  role.suresh = await giveRole(root, PERSON.suresh, 'manager', {
    businessId: BUSINESS.trust.id,
  });
  role.mohan = await giveRole(root, PERSON.mohan, 'cook', {
    ...main,
    endsAt: '2026-11-11T11:00:00+05:30',
  });
  role.drIyer = await giveRole(root, PERSON.drIyer, 'guard');
  role.msFarah = await giveRole(root, PERSON.msFarah, 'approver');
  role.divya = await giveRole(root, PERSON.divya, 'cook');
  role.meena = await giveRole(root, PERSON.meena, 'cook', { businessId: BUSINESS.cityTrust.id });
  role.ravi = await giveRole(root, PERSON.ravi, 'manager', { businessId: BUSINESS.northSchool.id });

  // The largest quantity of a request: 50 in each office, set before the day began.
  for (const [office, person, assignment] of [
    [BUSINESS.uni, PERSON.anand, role.anand],
    [BUSINESS.trust, PERSON.suresh, role.suresh],
    [BUSINESS.cityTrust, PERSON.meena, role.meena],
    [BUSINESS.northSchool, PERSON.ravi, role.ravi],
  ] as const) {
    await root
      .withSchema('office')
      .table('setting_values')
      .insert({
        org_id: person.orgId,
        campus_id: office.campusId,
        business_id: office.id,
        key: 'request.max_quantity',
        value: JSON.stringify(50),
        effective_from: '2026-11-01T00:00:00+05:30',
        set_at: '2026-11-01T00:00:00+05:30',
        set_by: person.id,
        role: 'manager',
        assignment_id: assignment,
      });
  }
});
afterAll(async () => {
  await root.raw('drop table if exists office.test_requests');
  await Promise.all([admin.destroy(), db.destroy(), root.destroy()]);
});
beforeEach(() => {
  clock.set(at('08:50'));
  reported.length = 0;
});

/** The real app, with the made-up feature mounted on it. */
const app = (): Express =>
  realApp(db, {
    clock,
    catalogue: CATALOGUE,
    routes: ROUTES,
    report: (err) => reported.push(err),
  });

type Person = Parameters<typeof passFor>[0];
/** A pass of this person, issued at the office's present moment; and the role they picked, if any. */
const as = (person: Person, picked?: string) => ({
  Authorization: `Bearer ${passFor(person, clock.now())}`,
  ...(picked === undefined ? {} : { 'X-Office-Role': picked }),
});
const raise = (person: Person, businessId: string, quantity: unknown = 10, picked?: string) =>
  request(app()).post('/requests').set(as(person, picked)).send({ businessId, quantity });
const raised = async (person: Person, businessId: string, quantity = 10): Promise<string> => {
  const res = await raise(person, businessId, quantity);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return (res.body as { id: string }).id;
};
const approve = (person: Person, id: string, picked?: string) =>
  request(app()).post(`/requests/${id}/approve`).set(as(person, picked));
const no = (res: { status: number; body: unknown }) => {
  const body = res.body as { error: string; code: string };
  return [res.status, body.code, body.error];
};
const historyOf = (recordId: string) =>
  rows<{
    actor_id: string;
    role: string;
    assignment_id: string;
    business_id: string | null;
    at: Date;
    act: string;
    change: unknown;
  }>(
    root,
    `select actor_id, role, assignment_id, business_id, at, act, change
       from office.history where record_id = ? order by seq`,
    [recordId],
  );
const statusOf = async (id: string) =>
  (
    await rows<{ status: string; approved_by: string | null }>(
      root,
      'select status, approved_by from office.test_requests where id = ?',
      [id],
    )
  )[0];

const NOT_ALLOWED = [
  403,
  'NOT_ALLOWED',
  'You are not allowed to do this. If you think you should be, ask the person who gives the roles.',
];
const NOT_ALLOWED_HERE = [
  403,
  'NOT_ALLOWED_HERE',
  'You are not allowed to do this in this Business.',
];

describe('permission, three ways', () => {
  it('the right role can', async () => {
    const res = await raise(PERSON.babu, BUSINESS.uni.id);

    expect([res.status, (res.body as { status: string }).status]).toEqual([201, 'RAISED']);
  });

  it('another role cannot', async () => {
    const before = await rows(root, 'select count(*)::int as n from office.test_requests');

    expect(no(await raise(PERSON.drIyer, BUSINESS.uni.id))).toEqual(NOT_ALLOWED);
    expect(no(await raise(PERSON.anil, BUSINESS.uni.id))).toEqual(NOT_ALLOWED);
    expect(await rows(root, 'select count(*)::int as n from office.test_requests')).toEqual(before);
  });

  it('a person with no role at all cannot', async () => {
    expect(no(await raise(PERSON.sagar, BUSINESS.uni.id))).toEqual(NOT_ALLOWED);
    expect(no(await request(app()).get('/requests').set(as(PERSON.sagar)))).toEqual(NOT_ALLOWED);
  });

  it('the right role in another office cannot (EC-X1-02)', async () => {
    expect(no(await raise(PERSON.babu, BUSINESS.trust.id))).toEqual(NOT_ALLOWED_HERE);
    expect(no(await raise(PERSON.suresh, BUSINESS.uni.id))).toEqual(NOT_ALLOWED_HERE);
  });

  it('a role held for every office of the campus can, in each of them', async () => {
    expect((await raise(PERSON.divya, BUSINESS.uni.id)).status).toBe(201);
    expect((await raise(PERSON.divya, BUSINESS.trust.id)).status).toBe(201);
  });

  it('a pass from another campus or another organisation still sees nothing', async () => {
    const id = await raised(PERSON.babu, BUSINESS.uni.id);

    for (const stranger of [PERSON.meena, PERSON.ravi]) {
      const res = await request(app()).get(`/requests/${id}`).set(as(stranger));

      expect(no(res)).toEqual([404, 'NOT_FOUND', 'There is no such request.']);
    }
  });

  it('who may not use a route learns nothing from it: the refusal comes before the input is even read', async () => {
    const res = await request(app())
      .post('/requests')
      .set(as(PERSON.drIyer))
      .send({ nonsense: true });

    expect(no(res)).toEqual(NOT_ALLOWED);
  });
});

describe('an id changed in the address (EC-X2-02)', () => {
  it("another office's record is refused, to read and to act on", async () => {
    const theirs = await raised(PERSON.suresh, BUSINESS.trust.id);

    expect(no(await request(app()).get(`/requests/${theirs}`).set(as(PERSON.babu)))).toEqual(
      NOT_ALLOWED_HERE,
    );
    expect(no(await approve(PERSON.anil, theirs))).toEqual(NOT_ALLOWED_HERE);
    expect(await statusOf(theirs)).toEqual({ status: 'RAISED', approved_by: null });
    // Its own people still open it.
    expect((await request(app()).get(`/requests/${theirs}`).set(as(PERSON.suresh))).status).toBe(
      200,
    );
  });

  it('an id that is not an id, or that nobody has, is simply not there', async () => {
    for (const address of [
      '/requests/not-an-id',
      '/requests/0c000000-0000-4000-8000-000000000001',
      "/requests/1'%20or%20'1'='1",
    ]) {
      const res = await request(app()).get(address).set(as(PERSON.babu));

      expect(res.status, address).toBe(404);
      expect((res.body as { code: string }).code).toBe('NOT_FOUND');
    }
    expect(reported).toEqual([]);
  });
});

describe('a role with dates works only inside them', () => {
  it('until its last moment it works; from that moment the next save is refused, in plain words (EC-X1-03)', async () => {
    clock.set(at('10:59'));
    const saved = await raised(PERSON.mohan, BUSINESS.uni.id);

    clock.set(at('11:00'));
    const res = await raise(PERSON.mohan, BUSINESS.uni.id);

    expect(no(res)).toEqual([
      403,
      'ROLE_ENDED',
      'Your role for this has ended, so this was not saved. If that is wrong, ask the person who gives the roles.',
    ]);
    // Nothing already saved is lost.
    expect(await statusOf(saved)).toEqual({ status: 'RAISED', approved_by: null });
  });
});

describe('"your role has ended" is said only to the person it is true of', () => {
  it('a role that has not begun yet gets the ordinary no: nothing has ended', async () => {
    await giveRole(root, PERSON.mrDas, 'cook', {
      businessId: BUSINESS.uni.id,
      startsAt: '2026-11-12T00:00:00+05:30',
    });

    expect(no(await raise(PERSON.mrDas, BUSINESS.uni.id))).toEqual(NOT_ALLOWED);
  });

  it('a person whose ended role could never do this gets the ordinary no', async () => {
    await giveRole(root, PERSON.sunita, 'guard', { endsAt: '2026-11-11T08:00:00+05:30' });

    expect(no(await raise(PERSON.sunita, BUSINESS.uni.id))).toEqual(NOT_ALLOWED);
  });

  it("so does a person with no role, when someone else's role has ended", async () => {
    clock.set(at('11:00'));

    expect((no(await raise(PERSON.mohan, BUSINESS.uni.id)) as unknown[])[1]).toBe('ROLE_ENDED');
    expect(no(await raise(PERSON.sagar, BUSINESS.uni.id))).toEqual(NOT_ALLOWED);
  });
});

describe('every act is in the history', () => {
  it('with the person, the role used, the office, the time by the office clock, and what changed', async () => {
    clock.set(at('09:05'));
    const id = await raised(PERSON.babu, BUSINESS.uni.id, 12.5);

    expect(await historyOf(id)).toEqual([
      {
        actor_id: PERSON.babu.id,
        role: 'cook',
        assignment_id: role.babu,
        business_id: BUSINESS.uni.id,
        at: at('09:05'),
        act: 'office.request.raise',
        change: { after: { status: 'RAISED', quantity: '12.500' } },
      },
    ]);
  });

  it('a second act on the same record adds a row beside the first; nothing is written over (EC-X3-03)', async () => {
    clock.set(at('09:05'));
    const id = await raised(PERSON.babu, BUSINESS.uni.id);
    clock.set(at('09:20'));
    await approve(PERSON.anil, id);

    const history = await historyOf(id);

    expect(history.map((row) => [row.act, row.actor_id, row.role, row.at])).toEqual([
      ['office.request.raise', PERSON.babu.id, 'cook', at('09:05')],
      ['office.request.approve', PERSON.anil.id, 'approver', at('09:20')],
    ]);
    expect(history[1]?.change).toEqual({
      before: { status: 'RAISED' },
      after: { status: 'APPROVED' },
    });
  });

  it('reading leaves no trace in it', async () => {
    const id = await raised(PERSON.babu, BUSINESS.uni.id);
    const before = await rows(root, 'select count(*)::int as n from office.history');

    await request(app()).get(`/requests/${id}`).set(as(PERSON.babu));
    await request(app()).get('/requests').set(as(PERSON.babu));

    expect(await rows(root, 'select count(*)::int as n from office.history')).toEqual(before);
  });

  it('a refused act leaves no row in it, and nothing else behind', async () => {
    const before = await rows(root, 'select count(*)::int as n from office.history');

    await raise(PERSON.babu, BUSINESS.trust.id);
    await raise(PERSON.babu, BUSINESS.uni.id, -5);

    expect(await rows(root, 'select count(*)::int as n from office.history')).toEqual(before);
  });
});

describe('the role an act is stamped with', () => {
  it('a person with one role that fits need not pick: the act is stamped with it', async () => {
    const id = await raised(PERSON.babu, BUSINESS.uni.id);

    expect((await historyOf(id))[0]?.role).toBe('cook');
  });

  it('a person with two roles that fit must pick one; nobody guesses', async () => {
    const res = await raise(PERSON.kiran, BUSINESS.uni.id);

    expect(no(res)).toEqual([
      400,
      'CHOOSE_ROLE',
      'You hold more than one role that can do this here. Pick the role you are working in, then try again.',
    ]);
  });

  it('the act is stamped with the role picked', async () => {
    const asCook = await raise(PERSON.kiran, BUSINESS.uni.id, 10, role.kiranCook);
    const asManager = await raise(PERSON.kiran, BUSINESS.uni.id, 10, role.kiranManager);

    expect([asCook.status, asManager.status]).toEqual([201, 201]);
    expect((await historyOf((asCook.body as { id: string }).id))[0]).toMatchObject({
      role: 'cook',
      assignment_id: role.kiranCook,
    });
    expect((await historyOf((asManager.body as { id: string }).id))[0]).toMatchObject({
      role: 'manager',
      assignment_id: role.kiranManager,
    });
  });

  it("someone else's role cannot be picked", async () => {
    const res = await raise(PERSON.babu, BUSINESS.uni.id, 10, role.anand);

    expect(no(res)).toEqual([
      403,
      'ROLE_NOT_YOURS',
      'The role you picked is not yours any more. Pick your role again.',
    ]);
  });

  it('nor a role of their own that is over', async () => {
    const over = await giveRole(root, PERSON.kiran, 'approver', {
      businessId: BUSINESS.uni.id,
      endsAt: '2026-11-11T08:00:00+05:30',
    });
    const id = await raised(PERSON.babu, BUSINESS.uni.id);

    const res = await approve(PERSON.kiran, id, over);

    expect((no(res) as unknown[])[1]).toBe('ROLE_NOT_YOURS');
  });

  it('the role picked must be able to do it here, even when another role of the person could', async () => {
    const id = await raised(PERSON.babu, BUSINESS.uni.id);

    const res = await approve(PERSON.kiran, id, role.kiranCook);

    expect(no(res)).toEqual([
      403,
      'WRONG_ROLE',
      'The role you are working in cannot do this here. If another of your roles can, switch to it and try again.',
    ]);
  });

  it('a picked role that is not an id is refused in plain words', async () => {
    const res = await raise(PERSON.babu, BUSINESS.uni.id, 10, 'head cook');

    expect(no(res)).toEqual([
      400,
      'INVALID_INPUT',
      'The role sent with this request cannot be read. Pick your role again.',
    ]);
  });

  it('to read, no role need be picked: any role that fits is enough', async () => {
    const res = await request(app()).get('/requests').set(as(PERSON.kiran));

    expect(res.status).toBe(200);
  });
});

describe('nobody approves their own request (EC-K1-02-01)', () => {
  it('the second act is refused, whatever roles the person holds; someone else does it', async () => {
    const id = await raised(PERSON.anand, BUSINESS.uni.id);

    expect(no(await approve(PERSON.anand, id))).toEqual([
      403,
      'OWN_WORK',
      'You raised this request yourself. Someone else must approve it.',
    ]);
    expect(await statusOf(id)).toEqual({ status: 'RAISED', approved_by: null });

    expect((await approve(PERSON.anil, id)).status).toBe(200);
    expect(await statusOf(id)).toEqual({ status: 'APPROVED', approved_by: PERSON.anil.id });
  });

  it('not even under another of their roles', async () => {
    const res = await raise(PERSON.kiran, BUSINESS.uni.id, 10, role.kiranCook);
    const id = (res.body as { id: string }).id;

    expect((no(await approve(PERSON.kiran, id, role.kiranManager)) as unknown[])[1]).toBe(
      'OWN_WORK',
    );
  });
});

describe('the same act twice, or by two people at once', () => {
  it('the same button pressed twice changes things once, and both presses get the same answer (EC-X3-01)', async () => {
    const id = await raised(PERSON.babu, BUSINESS.uni.id);

    const first = await approve(PERSON.anil, id);
    const second = await approve(PERSON.anil, id);

    expect([first.status, first.body]).toEqual([200, { id, status: 'APPROVED' }]);
    expect([second.status, second.body]).toEqual([200, { id, status: 'APPROVED' }]);
    expect((await historyOf(id)).map((row) => row.act)).toEqual([
      'office.request.raise',
      'office.request.approve',
    ]);
  });

  it('two people at the same moment: one succeeds, the other gets a clear message (EC-X3-02)', async () => {
    const id = await raised(PERSON.babu, BUSINESS.uni.id);

    const answers = await Promise.all([approve(PERSON.anil, id), approve(PERSON.msFarah, id)]);

    expect(answers.map((res) => res.status).sort()).toEqual([200, 409]);
    const late = answers.find((res) => res.status === 409);
    expect(late?.body).toEqual({
      error: 'Someone else has already approved this request.',
      code: 'ALREADY_DONE',
    });
    const history = await historyOf(id);
    expect(history.map((row) => row.act)).toEqual([
      'office.request.raise',
      'office.request.approve',
    ]);
    expect((await statusOf(id))?.approved_by).toBe(history[1]?.actor_id);
  });

  it('ten presses at once, by three people, still approve it once', async () => {
    const id = await raised(PERSON.babu, BUSINESS.uni.id);
    const hands = [PERSON.anil, PERSON.msFarah, PERSON.anand];

    const answers = await Promise.all(
      Array.from({ length: 10 }, (_unused, i) => approve(hands[i % hands.length], id)),
    );

    expect(answers.every((res) => res.status === 200 || res.status === 409)).toBe(true);
    expect(
      (await historyOf(id)).filter((row) => row.act === 'office.request.approve'),
    ).toHaveLength(1);
  });
});

describe('every input is checked, and the error reads the way a cook would say it (EC-X6-01)', () => {
  const refusedWith = async (quantity: unknown) =>
    no(await raise(PERSON.babu, BUSINESS.uni.id, quantity));

  it('zero and a negative number', async () => {
    const sentence = [400, 'INVALID_INPUT', 'The quantity must be more than zero.'];

    expect(await refusedWith(0)).toEqual(sentence);
    expect(await refusedWith(-5)).toEqual(sentence);
  });

  it('a huge number: more than the setting allows', async () => {
    expect(await refusedWith(5000)).toEqual([
      400,
      'INVALID_INPUT',
      'That is more than the 50 a request may hold in this office. Check the number.',
    ]);
  });

  it('words, nothing at all, or too fine a number', async () => {
    const number = [400, 'INVALID_INPUT', 'Enter the quantity as a number.'];

    expect(await refusedWith('five')).toEqual(number);
    expect(await refusedWith(null)).toEqual(number);
    const nothing = await request(app())
      .post('/requests')
      .set(as(PERSON.babu))
      .send({ businessId: BUSINESS.uni.id });
    expect(no(nothing)).toEqual(number);
    expect(await refusedWith(1.23456)).toEqual([
      400,
      'INVALID_INPUT',
      'Give the quantity to at most three decimal places.',
    ]);
  });

  it('a office that is not an id, something extra, or no body at all', async () => {
    const general = [
      400,
      'INVALID_INPUT',
      'Something in what was sent is not right. Check it and try again.',
    ];
    const send = (body: object | undefined) =>
      request(app()).post('/requests').set(as(PERSON.babu)).send(body);

    expect(no(await send({ businessId: 'main mess', quantity: 5 }))).toEqual([
      400,
      'INVALID_INPUT',
      'Pick a office from the list.',
    ]);
    expect(no(await send({ businessId: BUSINESS.uni.id, quantity: 5, cost: 1 }))).toEqual(general);
    expect(no(await send(undefined))).toEqual([
      400,
      'INVALID_INPUT',
      'Pick a office from the list.',
    ]);
    expect(no(await send([1, 2, 3]))).toEqual(general);
  });

  it('more than the server takes in one go is refused as too big, and is not a fault of the server', async () => {
    const res = await request(app())
      .post('/requests')
      .set(as(PERSON.babu))
      .send({ businessId: BUSINESS.uni.id, quantity: 5, note: 'x'.repeat(200_000) });

    expect(no(res)).toEqual([413, 'TOO_LARGE', 'That is too much to send in one go.']);
    expect(reported).toEqual([]);
  });

  it('a body that is not JSON at all is refused the same way, and is not a fault of the server', async () => {
    const res = await request(app())
      .post('/requests')
      .set(as(PERSON.babu))
      .set('Content-Type', 'application/json')
      .send('{"businessId": ');

    expect(no(res)).toEqual([
      400,
      'INVALID_INPUT',
      'Something in what was sent is not right. Check it and try again.',
    ]);
    expect(reported).toEqual([]);
  });

  it('a number the right size is taken exactly as it was typed', async () => {
    const id = await raised(PERSON.babu, BUSINESS.uni.id, 0.125);

    expect(
      await rows(root, 'select quantity, cost from office.test_requests where id = ?', [id]),
    ).toEqual([{ quantity: '0.125', cost: '5.00' }]);
  });
});

describe('a list shows only what the person may see (EC-X8-02, and the ground of EC-X8-01 and EC-X8-04)', () => {
  interface Listed {
    page: number;
    pageSize: number;
    total: number;
    rows: { id: string; businessId: string; cost?: string }[];
  }
  const list = async (person: Person, query = '') => {
    const res = await request(app()).get(`/requests${query}`).set(as(person));
    return { res, body: res.body as Listed };
  };
  beforeAll(async () => {
    clock.set(at('08:50'));
    await raised(PERSON.suresh, BUSINESS.trust.id, 7);
    await raised(PERSON.meena, BUSINESS.cityTrust.id, 7);
    for (let i = 0; i < 3; i += 1) await raised(PERSON.babu, BUSINESS.uni.id, 7);
  });

  it('only the businesses of their roles: rows, and the number of rows', async () => {
    const babu = (await list(PERSON.babu, '?pageSize=100')).body;
    const suresh = (await list(PERSON.suresh, '?pageSize=100')).body;
    const everyOffice = (await list(PERSON.msFarah, '?pageSize=100')).body;
    const inTable = async (businessId: string) =>
      (
        await rows<{ n: number }>(
          root,
          'select count(*)::int as n from office.test_requests where business_id = ?',
          [businessId],
        )
      )[0]?.n ?? -1;

    expect(new Set(babu.rows.map((row) => row.businessId))).toEqual(new Set([BUSINESS.uni.id]));
    expect(babu.total).toBe(await inTable(BUSINESS.uni.id));
    expect(new Set(suresh.rows.map((row) => row.businessId))).toEqual(new Set([BUSINESS.trust.id]));
    expect(suresh.total).toBe(await inTable(BUSINESS.trust.id));
    // A role for the whole campus sees both businesses of the campus, and still not the other campus.
    expect(everyOffice.total).toBe(
      (await inTable(BUSINESS.uni.id)) + (await inTable(BUSINESS.trust.id)),
    );
  });

  it('asking for a office that is not theirs is refused, not answered with an empty list', async () => {
    const { res } = await list(PERSON.babu, `?businessId=${BUSINESS.trust.id}`);

    expect(no(res)).toEqual(NOT_ALLOWED_HERE);
  });

  it('what a role may not see is absent from the data, not blank', async () => {
    const cook = (await list(PERSON.babu)).body;
    const manager = (await list(PERSON.anand)).body;

    expect(cook.rows.length).toBeGreaterThan(0);
    expect(cook.rows.every((row) => !('cost' in row))).toBe(true);
    expect(manager.rows.every((row) => typeof row.cost === 'string')).toBe(true);
    expect(JSON.stringify(cook)).not.toMatch(/cost/i);
  });

  it('nor when the record is opened by its id', async () => {
    const id = await raised(PERSON.babu, BUSINESS.uni.id);

    const cook = await request(app()).get(`/requests/${id}`).set(as(PERSON.babu));
    const manager = await request(app()).get(`/requests/${id}`).set(as(PERSON.anand));

    expect(cook.body).toEqual({
      id,
      businessId: BUSINESS.uni.id,
      quantity: '10.000',
      status: 'RAISED',
    });
    expect((manager.body as { cost: string }).cost).toBe('400.00');
  });

  it('a filter or an order the route does not offer is refused: hidden data cannot be felt for', async () => {
    for (const query of ['?cost=400', '?minCost=1', '?sort=cost', '?raisedBy=x']) {
      const { res } = await list(PERSON.babu, query);

      expect(no(res), query).toEqual([
        400,
        'INVALID_INPUT',
        'Something in what was sent is not right. Check it and try again.',
      ]);
    }
  });

  it('is paged: twenty rows unless asked, a hundred at most, and never the whole table', async () => {
    const usual = (await list(PERSON.babu)).body;
    const small = (await list(PERSON.babu, '?page=2&pageSize=2')).body;
    const first = (await list(PERSON.babu, '?page=1&pageSize=2')).body;

    expect([usual.page, usual.pageSize]).toEqual([1, 20]);
    expect(usual.rows.length).toBeLessThanOrEqual(20);
    expect([small.page, small.pageSize, small.rows.length]).toEqual([2, 2, 2]);
    expect(small.total).toBe(usual.total);
    expect(first.rows.map((row) => row.id)).not.toEqual(small.rows.map((row) => row.id));
    expect(no((await list(PERSON.babu, '?pageSize=101')).res)).toEqual([
      400,
      'INVALID_INPUT',
      'A page holds at most 100 rows.',
    ]);
    for (const query of ['?pageSize=0', '?page=0', '?page=-1', '?page=two', '?pageSize=2.5']) {
      expect((await list(PERSON.babu, query)).res.status, query).toBe(400);
    }
  });

  it('a page past the end is empty, and still says how many there are', async () => {
    const far = (await list(PERSON.babu, '?page=999&pageSize=100')).body;

    expect(far.rows).toEqual([]);
    expect(far.total).toBeGreaterThan(0);
  });
});

describe('a setting: its change is kept, and the behaviour follows', () => {
  let counter = 100;
  /** A made-up office of its own for one test: Anand is its manager, and its largest request is 50. */
  const businessWithMost50 = async (): Promise<string> => {
    counter += 1;
    const businessId = await makeBusiness(root, `0a400000-0000-4000-8000-000000000${counter}`);
    const assignment = await giveRole(root, PERSON.anand, 'manager', { businessId });
    await root
      .withSchema('office')
      .table('setting_values')
      .insert({
        org_id: PERSON.anand.orgId,
        campus_id: PERSON.anand.campusId,
        business_id: businessId,
        key: 'request.max_quantity',
        value: JSON.stringify(50),
        effective_from: '2026-11-01T00:00:00+05:30',
        set_at: '2026-11-01T00:00:00+05:30',
        set_by: PERSON.anand.id,
        role: 'manager',
        assignment_id: assignment,
      });
    return businessId;
  };
  const setMost = (person: Person, businessId: string, body: object) =>
    request(app())
      .put(`/businesses/${businessId}/settings/request.max_quantity`)
      .set(as(person))
      .send(body);
  const tooMuch = (most: number) => [
    400,
    'INVALID_INPUT',
    `That is more than the ${most} a request may hold in this office. Check the number.`,
  ];

  it('changing it changes what the office does, from that moment, and only in that office', async () => {
    const office = await businessWithMost50();
    expect(no(await raise(PERSON.anand, office, 60))).toEqual(tooMuch(50));

    clock.set(at('09:30'));
    const change = await setMost(PERSON.anand, office, { value: 80 });

    expect([change.status, change.body]).toEqual([200, { before: 50, after: 80 }]);
    expect((await raise(PERSON.anand, office, 60)).status).toBe(201);
    expect(no(await raise(PERSON.anand, office, 81))).toEqual(tooMuch(80));
    expect(no(await raise(PERSON.anand, BUSINESS.uni.id, 60))).toEqual(tooMuch(50));
  });

  it('the change keeps the old value, the new value, who and when', async () => {
    const office = await businessWithMost50();
    clock.set(at('09:45'));
    await setMost(PERSON.anand, office, { value: 70 });

    const values = await rows<{
      value: number;
      set_by: string;
      role: string;
      set_at: Date;
      effective_from: Date;
    }>(
      root,
      `select value, set_by, role, set_at, effective_from from office.setting_values
        where business_id = ? and key = 'request.max_quantity' order by seq`,
      [office],
    );
    const history = await rows<{
      actor_id: string;
      role: string;
      at: Date;
      act: string;
      change: unknown;
    }>(
      root,
      `select actor_id, role, at, act, change from office.history
        where record_type = 'setting' and business_id = ? order by seq`,
      [office],
    );

    // The value before is still there, untouched, beside the new one.
    expect(values.map((row) => row.value)).toEqual([50, 70]);
    expect(values[1]).toMatchObject({
      set_by: PERSON.anand.id,
      role: 'manager',
      set_at: at('09:45'),
      effective_from: at('09:45'),
    });
    expect(history).toEqual([
      {
        actor_id: PERSON.anand.id,
        role: 'manager',
        at: at('09:45'),
        act: 'office.request.limit',
        change: { key: 'request.max_quantity', before: 50, after: 70 },
      },
    ]);
  });

  it('a change set for a later moment waits for it; the office clock decides', async () => {
    const office = await businessWithMost50();
    clock.set(at('10:00'));
    const res = await setMost(PERSON.anand, office, {
      value: 20,
      effectiveFrom: '2026-11-11T18:00:00+05:30',
    });

    expect([res.status, res.body]).toEqual([200, { before: 50, after: 20 }]);
    clock.set(at('17:59'));
    expect((await raise(PERSON.anand, office, 30)).status).toBe(201);
    clock.set(at('18:00'));
    expect(no(await raise(PERSON.anand, office, 30))).toEqual(tooMuch(20));
  });

  it('of two changes for the same moment, the one made last holds', async () => {
    const office = await businessWithMost50();
    const from = { effectiveFrom: '2026-11-11T12:00:00+05:30' };
    await setMost(PERSON.anand, office, { value: 10, ...from });
    await setMost(PERSON.anand, office, { value: 30, ...from });

    clock.set(at('12:00'));

    expect((await raise(PERSON.anand, office, 25)).status).toBe(201);
    expect(no(await raise(PERSON.anand, office, 31))).toEqual(tooMuch(30));
  });

  it('only who holds the permission may change it, and only in their own office', async () => {
    const main = BUSINESS.uni.id;

    expect(no(await setMost(PERSON.babu, main, { value: 500 }))).toEqual(NOT_ALLOWED);
    expect(no(await setMost(PERSON.suresh, main, { value: 500 }))).toEqual(NOT_ALLOWED_HERE);
    expect(no(await setMost(PERSON.anand, main, { value: -1 }))).toEqual([
      400,
      'INVALID_INPUT',
      'The largest quantity must be more than zero.',
    ]);
    expect(no(await raise(PERSON.babu, main, 60))).toEqual(tooMuch(50));
  });

  it('a office whose setting was never set does not fall back on a number in the program: the act waits', async () => {
    const nowhere = await makeBusiness(root, '0a400000-0000-4000-8000-000000000099');
    await giveRole(root, PERSON.arjun, 'cook', { businessId: nowhere });

    expect(no(await raise(PERSON.arjun, nowhere, 1))).toEqual([
      409,
      'SETTING_MISSING',
      'The largest quantity for a request is not set for this office yet. Ask the manager to set it.',
    ]);
  });

  it('a value for the whole campus holds for a office with none of its own, and gives way to one that has', async () => {
    const own = await businessWithMost50();
    const none = await makeBusiness(root, '0a400000-0000-4000-8000-000000000098');
    const campusWide = await giveRole(root, PERSON.drRao, 'cook');
    await root
      .withSchema('office')
      .table('setting_values')
      .insert({
        org_id: PERSON.drRao.orgId,
        campus_id: PERSON.drRao.campusId,
        business_id: null,
        key: 'request.max_quantity',
        value: JSON.stringify(5),
        effective_from: '2026-11-10T00:00:00+05:30',
        set_at: '2026-11-10T00:00:00+05:30',
        set_by: PERSON.drRao.id,
        role: 'cook',
        assignment_id: campusWide,
      });

    expect(no(await raise(PERSON.drRao, none, 6))).toEqual(tooMuch(5));
    expect((await raise(PERSON.drRao, none, 5)).status).toBe(201);
    // The office's own value, though older, still holds there.
    expect((await raise(PERSON.drRao, own, 6)).status).toBe(201);
  });
});

describe('a request stays one transaction, as before', () => {
  it('an act refused after it began leaves nothing behind', async () => {
    const before = await rows(root, 'select count(*)::int as n from office.test_requests');

    await raise(PERSON.babu, BUSINESS.uni.id, 5000);

    expect(await rows(root, 'select count(*)::int as n from office.test_requests')).toEqual(before);
  });

  it('without a pass nothing is reached, and a wrong address is still 404 only to someone signed in', async () => {
    expect((await request(app()).get('/requests')).status).toBe(401);
    expect((await request(app()).get('/nothing-here').set(as(PERSON.babu))).status).toBe(404);
  });
});
