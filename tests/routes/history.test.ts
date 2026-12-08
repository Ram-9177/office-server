import type { Knex } from 'knex';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BUSINESS } from '../../src/db/seeds/businesses';
import { PERSON } from '../../src/db/seeds/people-and-structure';
import { resetDatabase } from '../../src/db/setup';
import { adminOfTestDb, appOfTestDb } from '../db/support';
import { no, office } from '../support/office';

let admin: Knex;
let db: Knex;
beforeAll(async () => {
  admin = adminOfTestDb();
  db = appOfTestDb();
  await resetDatabase(admin);

  // Three acts, in this order: one in an open Business, one in the limited one, one on the office.
  await as(PERSON.babu).post(`/businesses/${BUSINESS.uni.id}/matters`, { title: 'Open work' });
  await as(PERSON.kiran).post(`/businesses/${BUSINESS.family.id}/matters`, {
    title: 'Family work',
  });
  await as(PERSON.anand).post('/businesses', { code: 'NEW', name: 'New Venture', kind: 'company' });
});
afterAll(async () => {
  await Promise.all([admin.destroy(), db.destroy()]);
});

const as = (person: Parameters<ReturnType<typeof office>['as']>[0]) => office(db).as(person);
interface Seen {
  total: number;
  rows: { act: string; actor: { name: string }; business: { code: string } | null }[];
}
const seen = async (person: Parameters<typeof as>[0], query = '') =>
  (await as(person).get(`/history${query}`)).body as Seen;

describe('GET /history: the record of every act', () => {
  it('newest first, with who, the role used, what was done and where', async () => {
    const all = await seen(PERSON.anand);

    expect(all.total).toBe(3);
    expect(all.rows.map((row) => [row.actor.name, row.act, row.business?.code ?? null])).toEqual([
      ['Anand', 'office.business.manage', null],
      ['Kiran', 'office.matter.create', 'FH'],
      ['Babu', 'office.matter.create', 'SRU'],
    ]);
  });

  it('what happened inside a limited Business shows only to those named for it', async () => {
    const admins = await seen(PERSON.msFarah);

    expect(admins.rows.map((row) => row.actor.name)).toEqual(['Anand', 'Babu']);
    expect(admins.total).toBe(2);
  });

  it('can be narrowed to one person, one kind of record or one record, and is paged', async () => {
    expect((await seen(PERSON.anand, `?actorId=${PERSON.babu.id}`)).total).toBe(1);
    expect((await seen(PERSON.anand, '?recordType=business')).rows.map((row) => row.act)).toEqual([
      'office.business.manage',
    ]);
    const page = await seen(PERSON.anand, '?page=2&pageSize=2');
    expect(page.rows.map((row) => row.actor.name)).toEqual(['Babu']);
    expect((await as(PERSON.anand).get('/history?recordType=Business%20X')).status).toBe(400);
  });

  it('someone with no role does not read it (everyone else does, since 6 Dec); nor does anyone from another office', async () => {
    expect(no(await as(PERSON.anil).get('/history'))[0]).toBe(403);
    expect((await as(PERSON.babu).get('/history')).status).toBe(200);
    expect((await seen(PERSON.ravi)).total).toBe(0);
  });

  it('there is no way to change it or to remove from it', async () => {
    for (const call of [
      as(PERSON.anand).post('/history', {}),
      as(PERSON.anand).patch('/history', {}),
      as(PERSON.anand).delete('/history'),
    ]) {
      expect((await call).status).toBe(404);
    }
  });
});
