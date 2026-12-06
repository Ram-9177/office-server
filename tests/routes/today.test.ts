import type { Knex } from 'knex';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BUSINESS, MATTER } from '../../src/db/seeds/businesses';
import { PERSON } from '../../src/db/seeds/people-and-structure';
import { resetDatabase } from '../../src/db/setup';
import { makeDocx } from '../../src/text/extract';
import { adminOfTestDb, appOfTestDb } from '../db/support';
import { no, office } from '../support/office';
import { clockAt } from '../support/passes';

/** Batch 17: the morning page, within each person's reach. */
let admin: Knex;
let db: Knex;
type Person = Parameters<ReturnType<typeof office>['as']>[0];
const clock = clockAt();
const as = (person: Person) => office(db, { clock }).as(person, clock.now());
const day = (offset: number) =>
  new Date(clock.now().getTime() + offset * 86_400_000).toISOString().slice(0, 10);

async function file(title: string, matterId: string, person: Person): Promise<void> {
  const arrival = (await as(person).drop(`${title}.docx`, makeDocx([title]))).body as {
    id: string;
  };
  await as(person).post(`/inbox/${arrival.id}/file`, {
    matterId,
    room: 'working',
    docType: 'letter',
    title,
  });
}

beforeAll(async () => {
  admin = adminOfTestDb();
  db = appOfTestDb();
  await resetDatabase(admin);
  await file('Collector survey notice', MATTER.uniGeneral.id, PERSON.babu);
  await file('Family land partition', MATTER.familyGeneral.id, PERSON.anand);
  await as(PERSON.babu).post('/register', {
    direction: 'outward',
    businessId: BUSINESS.uni.id,
    entryDate: day(0),
    party: 'District Collector',
    subject: 'Reply on the land survey',
    mode: 'hand',
    dueDate: day(9),
  });
});

afterAll(async () => {
  await Promise.all([admin.destroy(), db.destroy()]);
});

describe('GET /today', () => {
  it('shows the Chairman what came in, what went out and what falls due', async () => {
    const res = await as(PERSON.drIyer).get('/today');
    expect(res.status).toBe(200);
    const body = res.body as {
      cameIn: { title: string }[];
      wentOut: { party: string }[];
      fallsDue: { subject: string; daysLeft: number }[];
    };
    expect(body.cameIn.map((each) => each.title).sort()).toEqual([
      'Collector survey notice',
      'Family land partition',
    ]);
    expect(body.wentOut.map((each) => each.party)).toEqual(['District Collector']);
    expect(body.fallsDue).toMatchObject([{ subject: 'Reply on the land survey', daysLeft: 9 }]);
  });

  it('keeps a limited Business out of reach for staff not named in it', async () => {
    const body = (await as(PERSON.suresh).get('/today')).body as { cameIn: { title: string }[] };
    expect(body.cameIn.map((each) => each.title)).toEqual(['Collector survey notice']);
  });

  it('counts every line in its totals, while each list shows the newest eight (6 Dec)', async () => {
    for (let n = 1; n <= 9; n += 1)
      await file(`Routine letter ${n}`, MATTER.uniGeneral.id, PERSON.babu);
    const body = (await as(PERSON.drIyer).get('/today')).body as {
      cameIn: unknown[];
      totals: { cameIn: number; wentOut: number; fallsDue: number; fallsDueThisWeek: number };
    };
    expect(body.cameIn).toHaveLength(8);
    expect(body.totals).toEqual({
      cameIn: 11,
      changed: expect.any(Number) as number,
      wentOut: 1,
      fallsDue: 1,
      fallsDueThisWeek: 0,
    });
    // Suresh is not named in the Family Business: its paper is not in his count.
    const his = (await as(PERSON.suresh).get('/today')).body as { totals: { cameIn: number } };
    expect(his.totals.cameIn).toBe(10);
  });

  it('is refused to a role that may not see papers', async () => {
    expect(no(await as(PERSON.msFarah).get('/today'))[0]).toBe(403);
  });
});
