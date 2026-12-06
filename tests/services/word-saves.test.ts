import type { Knex } from 'knex';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MATTER } from '../../src/db/seeds/businesses';
import { CAMPUS, PERSON } from '../../src/db/seeds/people-and-structure';
import { inScope } from '../../src/db/scope';
import { resetDatabase } from '../../src/db/setup';
import { makeDocx } from '../../src/text/extract';
import { beat } from '../../src/tick';
import { adminOfTestDb, appOfTestDb } from '../db/support';
import { headOfficeVault, office, testVaultsForTick } from '../support/office';
import { clockAt } from '../support/passes';

/**
 * Batch 17: a save made in Word comes in by itself, with the person and role it belongs to.
 */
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

async function file(title: string): Promise<{ id: string; itemId: string }> {
  const arrival = (await as(PERSON.babu).drop(`${title}.docx`, makeDocx([title, 'First words.'])))
    .body as { id: string };
  const res = await as(PERSON.babu).post(`/inbox/${arrival.id}/file`, {
    matterId: MATTER.hostelDpr.id,
    room: 'working',
    docType: 'letter',
    title,
  });
  const id = (res.body as { id: string }).id;
  const itemId = await inScope(
    db,
    scope,
    async (tx) =>
      (
        await tx
          .withSchema('office')
          .table('documents')
          .where('id', id)
          .first<{ vault_item_id: string }>('vault_item_id')
      ).vault_item_id,
  );
  return { id, itemId };
}

const versionsOf = (id: string) =>
  inScope(db, scope, (tx) =>
    tx.withSchema('office').table('versions').where('document_id', id).orderBy('n').select<
      {
        n: number;
        how: string | null;
        saved_by: string | null;
        saved_role: string | null;
        word_account: string | null;
      }[]
    >('n', 'how', 'saved_by', 'saved_role', 'word_account'),
  );

const runBeat = () =>
  beat({
    db,
    vaults: testVaultsForTick(),
    clock,
    office: () => Promise.resolve({ orgId: CAMPUS.aMain.orgId, campusId: CAMPUS.aMain.id }),
  });

beforeAll(async () => {
  admin = adminOfTestDb();
  db = appOfTestDb();
  await resetDatabase(admin);
  await inScope(db, scope, async (tx) => {
    await tx
      .withSchema('office')
      .table('shadow_users')
      .where('id', PERSON.suresh.id)
      .update({ email: 'suresh@made-up.example' });
    await tx
      .withSchema('office')
      .table('shadow_users')
      .where('id', PERSON.anand.id)
      .update({ email: 'anand@made-up.example' });
  });
});

afterAll(async () => {
  await Promise.all([admin.destroy(), db.destroy()]);
});

describe('a save in Word, after "Open in Word" in the app', () => {
  it('belongs to the person who opened it, with the role they opened it as, and keeps the account', async () => {
    const paper = await file('Hostel water tank letter');
    expect((await as(PERSON.babu).post(`/documents/${paper.id}/open-edit`)).status).toBe(201);
    later(5);
    await headOfficeVault().save(
      paper.itemId,
      makeDocx(['Hostel water tank letter', 'Changed in Word.']),
      clock.now(),
      {
        name: 'Office Desk 2',
        email: 'desk2@made-up.example',
      },
    );
    expect(await runBeat()).toBe(true);
    const kept = await versionsOf(paper.id);
    expect(kept).toHaveLength(2);
    expect(kept[0]).toMatchObject({ n: 1, how: 'inbox' });
    expect(kept[1]).toMatchObject({
      n: 2,
      how: 'word',
      saved_by: PERSON.babu.id,
      saved_role: 'staff',
      word_account: 'Office Desk 2 <desk2@made-up.example>',
    });
  });

  it('is kept once when the heartbeat runs twice', async () => {
    const paper = await file('Mess menu note');
    later(1);
    await headOfficeVault().save(paper.itemId, makeDocx(['Mess menu note', 'Twice?']), clock.now());
    await runBeat();
    await runBeat();
    expect(await versionsOf(paper.id)).toHaveLength(2);
  });
});

describe('a save in Word with no "Open in Word" in the app', () => {
  it('goes to the person whose work mail Word saved under, with their one role', async () => {
    later(60 * 24);
    const paper = await file('Bus contract renewal');
    later(3);
    await headOfficeVault().save(
      paper.itemId,
      makeDocx(['Bus contract renewal', 'Suresh wrote this.']),
      clock.now(),
      {
        name: 'Suresh',
        email: 'SURESH@made-up.example',
      },
    );
    await runBeat();
    expect((await versionsOf(paper.id))[1]).toMatchObject({
      how: 'word',
      saved_by: PERSON.suresh.id,
      saved_role: 'staff',
    });
  });

  it("names nobody's role when the person holds several", async () => {
    later(60 * 24);
    const paper = await file('Audit reply');
    later(3);
    await headOfficeVault().save(
      paper.itemId,
      makeDocx(['Audit reply', 'Anand wrote this.']),
      clock.now(),
      {
        name: 'Anand',
        email: 'anand@made-up.example',
      },
    );
    await runBeat();
    expect((await versionsOf(paper.id))[1]).toMatchObject({
      saved_by: PERSON.anand.id,
      saved_role: null,
    });
  });

  it('keeps an unknown account as it is and gives the save to nobody', async () => {
    later(60 * 24);
    const paper = await file('Canteen tender');
    later(3);
    await headOfficeVault().save(paper.itemId, makeDocx(['Canteen tender', 'Who?']), clock.now(), {
      name: 'Visitor',
      email: 'stranger@made-up.example',
    });
    await runBeat();
    expect((await versionsOf(paper.id))[1]).toMatchObject({
      how: 'word',
      saved_by: null,
      saved_role: null,
      word_account: 'Visitor <stranger@made-up.example>',
    });
  });
});

describe('accuracy of whose save it is (Sri, 5 Dec)', () => {
  it('a named person’s own Microsoft account wins over someone else’s open session', async () => {
    later(60 * 24);
    const paper = await file('Canteen tender note');
    expect((await as(PERSON.babu).post(`/documents/${paper.id}/open-edit`)).status).toBe(201);
    later(10);
    await headOfficeVault().save(
      paper.itemId,
      makeDocx(['Canteen tender note', 'Suresh typed this in Word.']),
      clock.now(),
      { name: 'Suresh', email: 'suresh@made-up.example' },
    );
    await runBeat();
    const kept = await versionsOf(paper.id);
    expect(kept.at(-1)).toMatchObject({
      how: 'word',
      saved_by: PERSON.suresh.id,
      saved_role: 'staff',
    });
  });

  it('after a closing note, a later save from the shared account is no longer that person’s', async () => {
    later(60 * 24);
    const paper = await file('Library hours note');
    expect((await as(PERSON.babu).post(`/documents/${paper.id}/open-edit`)).status).toBe(201);
    later(5);
    expect(
      (
        await as(PERSON.babu).post(`/documents/${paper.id}/close-edit`, {
          note: 'Set the new hours.',
        })
      ).status,
    ).toBe(201);
    later(30);
    await headOfficeVault().save(
      paper.itemId,
      makeDocx(['Library hours note', 'Someone else, on the shared account.']),
      clock.now(),
      { name: 'Office Desk 2', email: 'desk2@made-up.example' },
    );
    await runBeat();
    expect((await versionsOf(paper.id)).at(-1)).toMatchObject({ how: 'word', saved_by: null });
  });
});
