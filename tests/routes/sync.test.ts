import type { Knex } from 'knex';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PERSON } from '../../src/db/seeds/people-and-structure';
import { resetDatabase } from '../../src/db/setup';
import { adminOfTestDb, appOfTestDb } from '../db/support';
import { headOfficeVault, no, office } from '../support/office';
import { clockAt } from '../support/passes';

let admin: Knex;
let db: Knex;
type Person = Parameters<ReturnType<typeof office>['as']>[0];
const clock = clockAt();
const as = (person: Person) => office(db, { clock }).as(person, clock.now());

beforeAll(async () => {
  admin = adminOfTestDb();
  db = appOfTestDb();
  await resetDatabase(admin);
});

afterAll(async () => {
  await Promise.all([admin.destroy(), db.destroy()]);
});

describe('sync tick and room status', () => {
  it('picks up files saved directly into the vault on POST /sync/tick and updates sync status', async () => {
    await headOfficeVault().put(
      { room: 'inbox', folder: '', name: 'Board Notice Nov.txt' },
      Buffer.from('Draft notice placed by Word into Inbox', 'utf8'),
      clock.now(),
    );

    const tick = await as(PERSON.babu).post('/sync/tick');
    expect(tick.status).toBe(200);
    expect(tick.body).toMatchObject({
      arrived: 1,
      changed: 0,
      left: 0,
      versions: 0,
      strays: 0,
      missing: 0,
    });

    const status = await as(PERSON.babu).get('/sync/status');
    expect(status.status).toBe(200);
    const rooms = (status.body as { rooms: { room: string; hasCursor: boolean }[] }).rooms;
    expect(rooms.map((r) => r.room).sort()).toEqual(['inbox', 'working']);
    expect(rooms.every((r) => r.hasCursor)).toBe(true);

    // Cross-org isolation: Ravi in org B has empty sync status.
    const raviStatus = await as(PERSON.ravi).get('/sync/status');
    expect(raviStatus.status).toBe(200);
    expect((raviStatus.body as { rooms: unknown[] }).rooms).toEqual([]);
  });

  it('refuses sync tick and status for roles without inbox permissions', async () => {
    expect(no(await as(PERSON.msFarah).post('/sync/tick'))[0]).toBe(403);
    expect(no(await as(PERSON.drIyer).post('/sync/tick'))[0]).toBe(403);
    expect(no(await as(PERSON.msFarah).get('/sync/status'))[0]).toBe(403);
  });
});
