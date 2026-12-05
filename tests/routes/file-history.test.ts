import type { Knex } from 'knex';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MATTER } from '../../src/db/seeds/businesses';
import { CAMPUS, PERSON } from '../../src/db/seeds/people-and-structure';
import { inScope } from '../../src/db/scope';
import { resetDatabase } from '../../src/db/setup';
import { makeDocx } from '../../src/text/extract';
import { beat } from '../../src/tick';
import { adminOfTestDb, appOfTestDb } from '../db/support';
import { headOfficeVault, no, office, testVaultsForTick } from '../support/office';
import { clockAt } from '../support/passes';

/** Batch 17: every paper's own history, for everyone who may open the paper. */
let admin: Knex;
let db: Knex;
type Person = Parameters<ReturnType<typeof office>['as']>[0];
const clock = clockAt();
const as = (person: Person) => office(db, { clock }).as(person, clock.now());
const scope = {
  orgId: CAMPUS.aMain.orgId,
  campusId: CAMPUS.aMain.id,
  campusScope: 'SINGLE' as const,
  allowedCampuses: [],
};
const later = (minutes: number) => clock.set(new Date(clock.now().getTime() + minutes * 60_000));

async function file(title: string, matterId: string, person: Person): Promise<string> {
  const arrival = (await as(person).drop(`${title}.docx`, makeDocx([title, 'Words.']))).body as {
    id: string;
  };
  const res = await as(person).post(`/inbox/${arrival.id}/file`, {
    matterId,
    room: 'working',
    docType: 'letter',
    title,
  });
  if (res.status !== 201) throw new Error(JSON.stringify(res.body));
  return (res.body as { id: string }).id;
}

interface Row {
  what: string;
  who: { name: string } | null;
  role: { label: string } | null;
  wordAccount: string | null;
}
let paperId: string;
let familyId: string;

beforeAll(async () => {
  admin = adminOfTestDb();
  db = appOfTestDb();
  await resetDatabase(admin);
  paperId = await file('Library roof repair', MATTER.uniGeneral.id, PERSON.babu);
  later(2);
  await as(PERSON.babu).post(`/documents/${paperId}/open-edit`);
  later(3);
  const itemId = await inScope(
    db,
    scope,
    async (tx) =>
      (
        await tx
          .withSchema('office')
          .table('documents')
          .where('id', paperId)
          .first<{ vault_item_id: string }>('vault_item_id')
      ).vault_item_id,
  );
  await headOfficeVault().save(
    itemId,
    makeDocx(['Library roof repair', 'Estimate added.']),
    clock.now(),
    {
      name: 'Office Desk 2',
      email: 'desk2@made-up.example',
    },
  );
  await beat({
    db,
    vaults: testVaultsForTick(),
    clock,
    office: () => Promise.resolve({ orgId: CAMPUS.aMain.orgId, campusId: CAMPUS.aMain.id }),
  });
  later(2);
  await as(PERSON.anand).post(`/documents/${paperId}/stamp`, {
    size: 'revision',
    changeNote: 'Estimate agreed',
  });
  familyId = await file('Family trust minutes', MATTER.familyGeneral.id, PERSON.anand);
});

afterAll(async () => {
  await Promise.all([admin.destroy(), db.destroy()]);
});

describe('GET /documents/:id/history', () => {
  it('lists every act and every Word save, newest first, with person and role', async () => {
    const res = await as(PERSON.suresh).get(`/documents/${paperId}/history`);
    expect(res.status).toBe(200);
    const rows = (res.body as { rows: Row[] }).rows;
    expect(rows.map((r) => r.what)).toEqual([
      'Marked it Final, Rev 1',
      'Saved in Word, version 2',
      'Opened it in Word',
      'Filed it',
    ]);
    expect(rows[0]).toMatchObject({ who: { name: 'Anand' }, role: { label: 'Records owner' } });
    expect(rows[1]).toMatchObject({
      who: { name: 'Babu' },
      role: { label: 'Office staff' },
      wordAccount: 'Office Desk 2 <desk2@made-up.example>',
    });
  });

  it('is open to the Chairman, who may read every paper', async () => {
    expect((await as(PERSON.drIyer).get(`/documents/${paperId}/history`)).status).toBe(200);
  });

  it('answers "no such paper" to someone outside a limited Business', async () => {
    expect(no(await as(PERSON.babu).get(`/documents/${familyId}/history`))[0]).toBe(404);
    expect((await as(PERSON.kiran).get(`/documents/${familyId}/history`)).status).toBe(200);
  });

  it('answers "no such paper" for a Confidential paper to someone the room does not open for', async () => {
    const arrival = (
      await as(PERSON.babu).drop('Merger note.txt', Buffer.from('Made-up merger note'))
    ).body as { id: string };
    const filed = await as(PERSON.babu).post(`/inbox/${arrival.id}/file`, {
      matterId: MATTER.uniGeneral.id,
      room: 'confidential',
      docType: 'note',
      title: 'Merger note',
    });
    const id = (filed.body as { id: string }).id;
    expect((await as(PERSON.babu).get(`/documents/${id}/history`)).status).toBe(200);
    expect(no(await as(PERSON.suresh).get(`/documents/${id}/history`))[0]).toBe(404);
  });

  it('is paged', async () => {
    const res = await as(PERSON.babu).get(`/documents/${paperId}/history?pageSize=2`);
    expect(res.body).toMatchObject({ total: 4, pageSize: 2 });
    expect((res.body as { rows: unknown[] }).rows).toHaveLength(2);
  });
});
