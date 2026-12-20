import type { Knex } from 'knex';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MATTER } from '../../src/db/seeds/businesses';
import { PERSON } from '../../src/db/seeds/people-and-structure';
import { resetDatabase } from '../../src/db/setup';
import { makeDocx } from '../../src/text/extract';
import { adminOfTestDb, appOfTestDb } from '../db/support';
import { office } from '../support/office';

/**
 * UAT, 20 Dec 2026: History showed a Confidential paper's title, room and Matter to staff not named for
 * the room, though the paper itself stayed closed to them. Its acts, and the Inbox drop it came from,
 * now show only to those who may open that room.
 */
let admin: Knex;
let db: Knex;
type Person = Parameters<ReturnType<typeof office>['as']>[0];
const as = (person: Person) => office(db).as(person);

beforeAll(async () => {
  admin = adminOfTestDb();
  db = appOfTestDb();
  await resetDatabase(admin);
  for (const [name, title, room] of [
    ['Land.docx', 'Land offer from the made-up seller', 'confidential'],
    ['Hostel.docx', 'Hostel repair estimate', 'working'],
  ] as const) {
    const arrival = (await as(PERSON.babu).drop(name, makeDocx([title, 'Made-up words.'])))
      .body as { id: string };
    const filed = await as(PERSON.babu).post(`/inbox/${arrival.id}/file`, {
      matterId: MATTER.uniGeneral.id,
      room,
      docType: 'letter',
      title,
    });
    expect(filed.status).toBe(201);
  }
});
afterAll(async () => {
  await Promise.all([admin.destroy(), db.destroy()]);
});

const historyOf = async (person: Person) =>
  JSON.stringify((await as(person).get('/history?pageSize=100')).body);

describe('GET /history keeps the Confidential room closed', () => {
  it('staff not named for the room see nothing of its paper, nor the drop it came from', async () => {
    const theirs = await historyOf(PERSON.suresh);
    expect(theirs).not.toContain('Land offer');
    expect(theirs).not.toContain('Land.docx');
    expect(theirs).not.toContain('confidential');
    // The rest of the office's work still shows.
    expect(theirs).toContain('Hostel repair estimate');
    expect(theirs).toContain('Hostel.docx');
  });

  it('those who may open the room still see all of it', async () => {
    for (const person of [PERSON.babu, PERSON.drIyer]) {
      const theirs = await historyOf(person);
      expect(theirs).toContain('Land offer');
      expect(theirs).toContain('Land.docx');
    }
  });

  it('the count and the pages hide it too', async () => {
    const babu = (await as(PERSON.babu).get('/history')).body as { total: number };
    const suresh = (await as(PERSON.suresh).get('/history')).body as { total: number };
    expect(suresh.total).toBe(babu.total - 2);
  });
});
