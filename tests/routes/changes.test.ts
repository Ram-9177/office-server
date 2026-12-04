import type { Knex } from 'knex';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MATTER } from '../../src/db/seeds/businesses';
import { PERSON } from '../../src/db/seeds/people-and-structure';
import { resetDatabase } from '../../src/db/setup';
import { makeDocxWithChanges } from '../../src/text/diff';
import { makeDocx } from '../../src/text/extract';
import { adminOfTestDb, appOfTestDb } from '../db/support';
import { no, office } from '../support/office';
import { clockAt } from '../support/passes';

let admin: Knex;
let db: Knex;
type Person = Parameters<ReturnType<typeof office>['as']>[0];
const clock = clockAt();
const as = (person: Person) => office(db, { clock }).as(person, clock.now());

async function fileDocx(
  name: string,
  bytes: Buffer,
  title: string,
  matterId = MATTER.hostelDpr.id,
  room = 'working',
  person: Person = PERSON.babu,
): Promise<string> {
  const arrival = (await as(person).drop(name, bytes)).body as { id: string };
  const res = await as(person).post(`/inbox/${arrival.id}/file`, {
    matterId,
    room,
    docType: 'letter',
    title,
  });
  if (res.status !== 201) throw new Error(`Not filed: ${JSON.stringify(res.body)}`);
  return (res.body as { id: string }).id;
}

let docId: string;
let rev1Id: string;
let limitedDocId: string;

beforeAll(async () => {
  admin = adminOfTestDb();
  db = appOfTestDb();
  await resetDatabase(admin);

  docId = await fileDocx(
    'Loan letter.docx',
    makeDocx(['Sub: Loan for Hostel Block', 'We request a term loan of 9.5 crore.']),
    'Hostel loan letter',
  );
  const stampRes = await as(PERSON.babu).post(`/documents/${docId}/stamp`, {
    size: 'revision',
    changeNote: 'First stamped copy',
  });
  rev1Id = (stampRes.body as { revision: { id: string } }).revision.id;

  // Record an editing session, then save v2 with tracked changes.
  clock.set(new Date(clock.now().getTime() + 60_000));
  const sess = await as(PERSON.babu).post(`/documents/${docId}/open-edit`);
  expect(sess.status).toBe(201);

  clock.set(new Date(clock.now().getTime() + 60_000));
  const v2 = await as(PERSON.babu).upload(
    `/documents/${docId}/versions?name=Loan%20letter.docx`,
    makeDocxWithChanges([
      { runs: [{ kind: 'text', text: 'Sub: Loan for Hostel Block' }] },
      {
        runs: [
          { kind: 'text', text: 'We request a term loan of ' },
          { kind: 'del', author: 'Babu', date: '2026-12-04T09:00:00Z', text: '9.5' },
          { kind: 'ins', author: 'Babu', date: '2026-12-04T09:00:00Z', text: '10.2' },
          { kind: 'text', text: ' crore.' },
        ],
      },
      {
        runs: [
          {
            kind: 'ins',
            author: 'Anand',
            date: '2026-12-04T09:05:00Z',
            text: 'Annexure C enclosed.',
          },
        ],
      },
    ]),
  );
  expect(v2.status).toBe(201);

  limitedDocId = await fileDocx(
    'Family note.docx',
    makeDocx(['Private family note']),
    'Family note',
    MATTER.familyGeneral.id,
    'working',
    PERSON.kiran,
  );
});

afterAll(async () => {
  await Promise.all([admin.destroy(), db.destroy()]);
});

describe('Who changed what: editing sessions, tracked changes and version comparison', () => {
  it('records editing sessions and reads tracked changes from .docx', async () => {
    const res = await as(PERSON.drIyer).get(`/documents/${docId}/changes`);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      tracked: {
        supported: true,
        totalChanges: 3,
        authors: [
          { author: 'Babu', count: 2 },
          { author: 'Anand', count: 1 },
        ],
      },
      sessions: {
        total: 1,
        rows: [{ user: { id: PERSON.babu.id, name: 'Babu' } }],
      },
    });
  });

  it('compares v1 and v2 (or rev:<id> and working) at paragraph level and attributes session editors', async () => {
    const res = await as(PERSON.drIyer).get(`/documents/${docId}/compare?from=v1&to=v2`);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      from: { ref: 'v1', label: 'v1' },
      to: { ref: 'v2', label: 'v2' },
      summary: { same: 1, changed: 1, added: 1, removed: 0 },
      sessionEditors: ['Babu'],
    });

    const revCompare = await as(PERSON.babu).get(
      `/documents/${docId}/compare?from=rev:${rev1Id}&to=working`,
    );
    expect(revCompare.status).toBe(200);
    expect((revCompare.body as { from: { label: string } }).from.label).toBe('Rev 1');
  });

  it('enforces role permissions, read-only rules, limited Businesses, and cross-org RLS', async () => {
    expect(no(await as(PERSON.msFarah).post(`/documents/${docId}/open-edit`))[0]).toBe(403);
    expect(no(await as(PERSON.drIyer).post(`/documents/${docId}/open-edit`))[0]).toBe(403);
    expect(no(await as(PERSON.msFarah).get(`/documents/${docId}/changes`))[0]).toBe(403);
    expect(no(await as(PERSON.msFarah).get(`/documents/${docId}/compare?from=v1&to=v2`))[0]).toBe(
      403,
    );
    expect(no(await as(PERSON.babu).get(`/documents/${limitedDocId}/changes`))[0]).toBe(404);
    expect(
      no(await as(PERSON.babu).get(`/documents/${limitedDocId}/compare?from=v1&to=working`))[0],
    ).toBe(404);
    expect(no(await as(PERSON.ravi).get(`/documents/${docId}/changes`))[0]).toBe(404);
  });
});
