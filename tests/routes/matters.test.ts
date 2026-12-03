import type { Knex } from 'knex';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BUSINESS, MATTER } from '../../src/db/seeds/businesses';
import { PERSON } from '../../src/db/seeds/people-and-structure';
import { resetDatabase } from '../../src/db/setup';
import { adminOfTestDb, appOfTestDb } from '../db/support';
import { column, no, office } from '../support/office';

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

const as = (person: Parameters<ReturnType<typeof office>['as']>[0]) => office(db).as(person);
const inUni = `/businesses/${BUSINESS.uni.id}/matters`;
const inFamily = `/businesses/${BUSINESS.family.id}/matters`;
const titles = async (person = PERSON.babu, address = inUni) =>
  column(await as(person).get(address), 'title');
const create = async (title: string, person = PERSON.babu, address = inUni) =>
  ((await as(person).post(address, { title })).body as { id: string }).id;

describe('the Matters of a Business', () => {
  it('are listed by title for whoever may see the Business, with the Business they are in', async () => {
    const res = await as(PERSON.babu).get(inUni);

    expect(res.status).toBe(200);
    expect(column(res, 'title')).toEqual(['Banking', 'General', 'Hostel Block DPR']);
    expect(res.body).toMatchObject({
      total: 3,
      business: { id: BUSINESS.uni.id, code: 'SRU', name: 'Sunrise University', state: 'open' },
    });
    expect((await as(PERSON.drIyer).get(inUni)).status).toBe(200);
  });

  it('one Matter opens by its id, for the same people', async () => {
    const res = await as(PERSON.babu).get(`/matters/${MATTER.hostelDpr.id}`);

    expect(res.body).toEqual({
      id: MATTER.hostelDpr.id,
      businessId: BUSINESS.uni.id,
      title: 'Hostel Block DPR',
      kind: 'project',
      state: 'open',
      closedAt: null,
      closedReason: null,
      mergedInto: null,
      business: { id: BUSINESS.uni.id, code: 'SRU', name: 'Sunrise University', state: 'open' },
    });
  });

  it('the admin runs the system and does not see what is filed: no Matters for her', async () => {
    expect(no(await as(PERSON.msFarah).get(inUni))[0]).toBe(403);
    expect(no(await as(PERSON.msFarah).get(`/matters/${MATTER.banking.id}`))[0]).toBe(403);
  });

  it('a limited Business gives its Matters only to the people named, and says "no such" to the rest', async () => {
    expect(await titles(PERSON.kiran, inFamily)).toEqual(['General']);
    expect(await titles(PERSON.anand, inFamily)).toEqual(['General']);
    expect(await titles(PERSON.drIyer, inFamily)).toEqual(['General']);
    for (const person of [PERSON.babu, PERSON.suresh]) {
      expect(no(await as(person).get(inFamily)), person.name).toEqual([
        404,
        'NOT_FOUND',
        'There is no such Business.',
      ]);
      expect(no(await as(person).get(`/matters/${MATTER.familyGeneral.id}`))[0]).toBe(404);
      expect(no(await as(person).post(inFamily, { title: 'Sneaked in' }))[0]).toBe(404);
    }
    // Kiran is named for that one Business, and for no other.
    expect(no(await as(PERSON.kiran).get(inUni))).toEqual([
      403,
      'NOT_ALLOWED_HERE',
      'You are not allowed to do this in this Business.',
    ]);
  });

  it('nothing of another office or another organisation can be reached', async () => {
    expect(no(await as(PERSON.meena).get(inUni))[0]).toBe(404);
    expect(no(await as(PERSON.ravi).get(inUni))[0]).toBe(404);
    expect(no(await as(PERSON.ravi).get(`/matters/${MATTER.banking.id}`))[0]).toBe(404);
    expect(no(await as(PERSON.babu).get(`/matters/${MATTER.northGeneral.id}`))[0]).toBe(404);
  });
});

describe('creating a Matter: any staff member, while filing', () => {
  it('office staff create one; it is a project unless said, and it is in the history with the Business', async () => {
    const res = await as(PERSON.babu).post(inUni, { title: '  Auditorium   tender ' });
    const made = res.body as { id: string };

    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ title: 'Auditorium tender', kind: 'project', state: 'open' });
    expect(await titles()).toContain('Auditorium tender');
    const history = await as(PERSON.anand).get(`/history?recordId=${made.id}`);
    expect((history.body as { rows: object[] }).rows).toMatchObject([
      {
        actor: { name: 'Babu' },
        role: 'Office staff',
        act: 'office.matter.create',
        recordType: 'matter',
        business: { id: BUSINESS.uni.id, code: 'SRU' },
      },
    ]);
  });

  it('a standing Matter is created by saying so', async () => {
    const res = await as(PERSON.suresh).post(inUni, {
      title: 'Statutory returns',
      kind: 'standing',
    });

    expect(res.body).toMatchObject({ kind: 'standing' });
  });

  it('the same title twice in a Business is refused, whatever the capitals; another Business may have it', async () => {
    expect(no(await as(PERSON.babu).post(inUni, { title: 'BANKING' }))).toEqual([
      409,
      'ALREADY_EXISTS',
      '"Banking" already exists in Sunrise University. Use it instead of creating a second one.',
    ]);
    expect(
      (await as(PERSON.babu).post(`/businesses/${BUSINESS.trust.id}/matters`, { title: 'Banking' }))
        .status,
    ).toBe(201);
  });

  it('a person named for one Business creates there, and nowhere else', async () => {
    expect((await as(PERSON.kiran).post(inFamily, { title: 'Land records' })).status).toBe(201);
    expect(no(await as(PERSON.kiran).post(inUni, { title: 'Not his' }))[0]).toBe(403);
  });

  it('the Chairman and the admin create none; a title is needed', async () => {
    expect((await as(PERSON.drIyer).post(inUni, { title: 'From the top' })).status).toBe(403);
    expect((await as(PERSON.msFarah).post(inUni, { title: 'From IT' })).status).toBe(403);
    expect(no(await as(PERSON.babu).post(inUni, { title: ' ' }))).toEqual([
      400,
      'INVALID_INPUT',
      'Give the Matter a title.',
    ]);
    expect((await as(PERSON.babu).post(inUni, { title: 'X', kind: 'forever' })).status).toBe(400);
  });
});

describe('renaming, closing and reopening a Matter: the records owner', () => {
  it('office staff cannot do any of it', async () => {
    const id = MATTER.banking.id;

    expect((await as(PERSON.babu).patch(`/matters/${id}`, { title: 'Banks' })).status).toBe(403);
    expect((await as(PERSON.babu).post(`/matters/${id}/close`, { reason: 'Done' })).status).toBe(
      403,
    );
    expect((await as(PERSON.babu).post(`/matters/${id}/reopen`)).status).toBe(403);
    expect(
      (await as(PERSON.babu).post(`/matters/${id}/merge`, { intoId: MATTER.uniGeneral.id })).status,
    ).toBe(403);
  });

  it('a rename keeps the old title in the history, and refuses a title that is taken', async () => {
    const id = await create('Canteen contract');
    const res = await as(PERSON.anand).patch(`/matters/${id}`, { title: 'Canteen contract 2026' });

    expect(res.body).toMatchObject({ title: 'Canteen contract 2026' });
    const history = await as(PERSON.anand).get(`/history?recordId=${id}`);
    expect((history.body as { rows: { change: object }[] }).rows[0]?.change).toEqual({
      before: { title: 'Canteen contract' },
      after: { title: 'Canteen contract 2026' },
    });
    expect(no(await as(PERSON.anand).patch(`/matters/${id}`, { title: 'banking' }))[1]).toBe(
      'ALREADY_EXISTS',
    );
    expect((await as(PERSON.anand).patch(`/matters/${id}`, {})).status).toBe(400);
  });

  it('a closed Matter leaves the pick list and can be reopened; a reason is needed', async () => {
    const id = await create('Convocation 2026');

    expect(no(await as(PERSON.anand).post(`/matters/${id}/close`, { reason: '' }))[2]).toBe(
      'Say in a few words why the Matter is being closed.',
    );
    const closed = await as(PERSON.anand).post(`/matters/${id}/close`, {
      reason: 'The convocation is over',
    });
    expect(closed.body).toMatchObject({
      state: 'closed',
      closedReason: 'The convocation is over',
    });
    expect(await titles()).not.toContain('Convocation 2026');
    expect(await titles(PERSON.babu, `${inUni}?state=closed`)).toEqual(['Convocation 2026']);
    // Pressed twice: done once.
    expect(
      (await as(PERSON.anand).post(`/matters/${id}/close`, { reason: 'Again' })).body,
    ).toMatchObject({ closedReason: 'The convocation is over' });

    const opened = await as(PERSON.anand).post(`/matters/${id}/reopen`);
    expect(opened.body).toMatchObject({ state: 'open', closedAt: null, closedReason: null });
    expect(await titles()).toContain('Convocation 2026');
    expect((await as(PERSON.anand).get(`/history?recordId=${id}`)).body).toMatchObject({
      total: 3,
    });
  });
});

describe('merging twins: two Matters that turn out to be the same', () => {
  it('the one that goes says where it went, and leaves every list', async () => {
    const from = await create('Hostel DPR');
    const res = await as(PERSON.anand).post(`/matters/${from}/merge`, {
      intoId: MATTER.hostelDpr.id,
    });

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ state: 'merged', mergedInto: MATTER.hostelDpr.id });
    expect(await titles(PERSON.babu, `${inUni}?state=all`)).not.toContain('Hostel DPR');
    expect((await as(PERSON.babu).get(`/matters/${from}`)).body).toMatchObject({
      state: 'merged',
      mergedInto: MATTER.hostelDpr.id,
    });
    const history = await as(PERSON.anand).get(`/history?recordId=${from}`);
    expect((history.body as { rows: { change: object }[] }).rows[0]?.change).toEqual({
      before: { state: 'open', title: 'Hostel DPR' },
      after: { state: 'merged', mergedInto: MATTER.hostelDpr.id, intoTitle: 'Hostel Block DPR' },
      papersMoved: 0,
    });
    // Its title is free again: the twin is gone from the lists.
    expect((await as(PERSON.babu).post(inUni, { title: 'Hostel DPR' })).status).toBe(201);
  });

  it('a merged Matter is never changed, closed, reopened or merged again', async () => {
    const from = await create('Twin one');
    await as(PERSON.anand).post(`/matters/${from}/merge`, { intoId: MATTER.uniGeneral.id });
    const gone = [
      409,
      'MATTER_MERGED',
      'This Matter was merged into another one. Open that Matter instead.',
    ];

    expect(no(await as(PERSON.anand).patch(`/matters/${from}`, { title: 'Back' }))).toEqual(gone);
    expect(
      no(await as(PERSON.anand).post(`/matters/${from}/close`, { reason: 'Why not' })),
    ).toEqual(gone);
    expect(no(await as(PERSON.anand).post(`/matters/${from}/reopen`))).toEqual(gone);
    expect(
      no(await as(PERSON.anand).post(`/matters/${from}/merge`, { intoId: MATTER.banking.id })),
    ).toEqual(gone);
  });

  it('only into an open Matter of the same Business, and never into itself', async () => {
    const from = await create('Twin two');
    const closed = await create('Old file');
    await as(PERSON.anand).post(`/matters/${closed}/close`, { reason: 'Finished' });
    const merge = (intoId: string) => as(PERSON.anand).post(`/matters/${from}/merge`, { intoId });

    expect(no(await merge(from))).toEqual([
      400,
      'INVALID_INPUT',
      'Pick a different Matter to merge this one into.',
    ]);
    expect(no(await merge(MATTER.trustGeneral.id))).toEqual([
      400,
      'INVALID_INPUT',
      'Two Matters can be merged only inside the same Business.',
    ]);
    expect(no(await merge(closed))).toEqual([
      409,
      'MATTER_NOT_OPEN',
      '"Old file" is not open. Merge into a Matter that is open, or reopen it first.',
    ]);
    expect(no(await merge(MATTER.northGeneral.id))[0]).toBe(404);
    expect((await as(PERSON.babu).get(`/matters/${from}`)).body).toMatchObject({ state: 'open' });
  });

  it('a closed Matter can still be merged away, and the history says what it was', async () => {
    const from = await create('Closed twin');
    await as(PERSON.anand).post(`/matters/${from}/close`, { reason: 'Finished' });

    const res = await as(PERSON.anand).post(`/matters/${from}/merge`, {
      intoId: MATTER.uniGeneral.id,
    });
    expect(res.body).toMatchObject({ state: 'merged' });
    const history = await as(PERSON.anand).get(`/history?recordId=${from}`);
    expect(
      (history.body as { rows: { change: { before: object } }[] }).rows[0]?.change.before,
    ).toEqual({ state: 'closed', title: 'Closed twin' });
  });
});
