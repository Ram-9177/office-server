import type { Knex } from 'knex';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PERSON } from '../../src/db/seeds/people-and-structure';
import { MATTER } from '../../src/db/seeds/businesses';
import { resetDatabase } from '../../src/db/setup';
import { memoryStore, openBench } from '../../src/dev/bench';
import { BENCH_DOORS } from '../../src/dev/ping-door';
import { joinDoors, OFFICE_DOORS } from '../../src/doors';
import { adminOfTestDb, appOfTestDb } from '../db/support';
import { realApp } from '../support/app';
import { column, headOfficeVault, office } from '../support/office';
import { NOW, passFor, platform } from '../support/passes';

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

const devApp = () =>
  realApp(db, {
    dev: {
      privateKey: platform.privateKey,
      bench: {
        bench: openBench(memoryStore()),
        admin,
        doors: joinDoors(OFFICE_DOORS, BENCH_DOORS),
      },
    },
  });
const bench = (address: string, body: object, person = PERSON.babu) =>
  request(devApp())
    .post(address)
    .set('Authorization', `Bearer ${passFor(person)}`)
    .send(body);
const as = (person: Parameters<ReturnType<typeof office>['as']>[0]) => office(db).as(person);

describe("the bench's hands on the shared Microsoft account", () => {
  it('saves a file into the Inbox folder as Word would: the app knows nothing until it looks', async () => {
    const res = await bench('/bench/vault/inbox', { name: 'Typed in Word.docx', text: 'Dear Sir' });

    expect(res.status).toBe(200);
    expect(
      await headOfficeVault().find({ room: 'inbox', folder: '', name: 'Typed in Word.docx' }),
    ).toBeDefined();
    expect(column(await as(PERSON.babu).get('/inbox'))).toEqual([]);
    await as(PERSON.babu).post('/inbox/look');
    expect(column(await as(PERSON.babu).get('/inbox'))).toEqual(['Typed in Word.docx']);
  });

  it('saves over a working file as Word would: the next look makes it a version with nobody named', async () => {
    const arrival = ((await as(PERSON.babu).get('/inbox')).body as { rows: { id: string }[] })
      .rows[0];
    const paper = (
      await as(PERSON.babu).post(`/inbox/${arrival?.id}/file`, {
        matterId: MATTER.uniGeneral.id,
        room: 'working',
        title: 'Typed in Word',
        docType: 'letter',
      })
    ).body as { id: string };

    const res = await bench('/bench/vault/working', {
      documentId: paper.id,
      text: 'Dear Sir, further to',
    });

    expect(res.status).toBe(200);
    await as(PERSON.babu).post('/inbox/look');
    const card = (await as(PERSON.babu).get(`/documents/${paper.id}`)).body as {
      versions: { n: number; savedBy: object | null; savedAt: string }[];
    };
    expect(card.versions[0]).toMatchObject({ n: 2, savedBy: null, savedAt: NOW.toISOString() });
    expect(
      (await bench('/bench/vault/working', { documentId: PERSON.babu.id, text: 'x' })).status,
    ).toBe(404);
  });

  it('sits behind the pass check, checks what it is sent, and is not there at all outside development', async () => {
    expect(
      (await request(devApp()).post('/bench/vault/inbox').send({ name: 'a.txt', text: 'a' }))
        .status,
    ).toBe(401);
    expect((await bench('/bench/vault/inbox', { name: '', text: 'a' })).status).toBe(400);
    expect(
      (await bench('/bench/vault/inbox', { name: 'a.txt', text: 'a', room: 'records' })).status,
    ).toBe(400);
    // Another office's person saves into their own office's account, never this one.
    await bench('/bench/vault/inbox', { name: 'city.txt', text: 'city' }, PERSON.meena);
    expect(
      await headOfficeVault().find({ room: 'inbox', folder: '', name: 'city.txt' }),
    ).toBeUndefined();

    const shipped = request(realApp(db))
      .post('/bench/vault/inbox')
      .set('Authorization', `Bearer ${passFor(PERSON.babu)}`)
      .send({ name: 'a.txt', text: 'a' });
    expect((await shipped).status).toBe(404);
  });
});
