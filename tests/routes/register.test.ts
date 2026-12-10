import type { Knex } from 'knex';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BUSINESS, MATTER } from '../../src/db/seeds/businesses';
import { PERSON } from '../../src/db/seeds/people-and-structure';
import { resetDatabase } from '../../src/db/setup';
import { finYearOf, numberOf } from '../../src/services/registers';
import { adminOfTestDb, appOfTestDb } from '../db/support';
import { column, no, office } from '../support/office';
import { clockAt, NOW } from '../support/passes';

let admin: Knex;
let db: Knex;
type Person = Parameters<ReturnType<typeof office>['as']>[0];
const clock = clockAt();
const as = (person: Person) => office(db, { clock }).as(person, clock.now());

interface Line {
  id: string;
  number: string;
  direction: string;
  party: string;
  subject: string;
  revision: string | null;
  theirRef: string | null;
  proof: string | null;
  struck: { reason: string } | null;
  enteredBy: { name: string };
}
interface Card {
  status: string;
  currentRevision: string | null;
  revisions: { id: string; label: string; went: Line[] }[];
  holders: { receiver: string; holds: string; since: string; behind: boolean; number: string }[];
}
const card = async (id: string, person: Person = PERSON.babu) =>
  (await as(person).get(`/documents/${id}`)).body as Card;

async function file(
  name: string,
  text: string,
  tags: { matterId?: string; title: string; room?: string },
  person: Person = PERSON.babu,
): Promise<string> {
  const arrival = (await as(person).drop(name, text)).body as { id: string };
  const res = await as(person).post(`/inbox/${arrival.id}/file`, {
    matterId: MATTER.banking.id,
    room: 'working',
    docType: 'letter',
    ...tags,
  });
  if (res.status !== 201) throw new Error(`Not filed: ${JSON.stringify(res.body)}`);
  return (res.body as { id: string }).id;
}
const save = (id: string, text: string, name: string) =>
  as(PERSON.babu).upload(`/documents/${id}/versions?name=${encodeURIComponent(name)}`, text);
const press = async (
  id: string,
  size: string,
  changeNote: string,
  person: Person = PERSON.babu,
) => {
  const res = await as(person).post(`/documents/${id}/stamp`, { size, changeNote });
  if (res.status !== 201) throw new Error(`Not stamped: ${JSON.stringify(res.body)}`);
  return (res.body as { revision: { id: string } }).revision.id;
};
const inward = (more: object = {}, person: Person = PERSON.babu) =>
  as(person).post('/register', {
    direction: 'inward',
    businessId: BUSINESS.uni.id,
    entryDate: '2026-11-10',
    party: 'The Registrar',
    subject: 'Hostel fee circular',
    mode: 'post',
    ...more,
  });
const went = (revisionId: string, more: object = {}, person: Person = PERSON.babu) =>
  as(person).post(`/revisions/${revisionId}/went`, {
    receiver: 'The bank, loans desk',
    sentOn: '2026-11-11',
    mode: 'hand',
    ...more,
  });
const list = (query = '', person: Person = PERSON.babu) => as(person).get(`/register${query}`);

let letter: string;
let rev1: string;
beforeAll(async () => {
  admin = adminOfTestDb();
  db = appOfTestDb();
  await resetDatabase(admin);
  letter = await file('loan letter.docx', 'letter one', { title: 'Loan request letter' });
  rev1 = await press(letter, 'revision', 'First issue to the bank');
});
afterAll(async () => {
  await Promise.all([admin.destroy(), db.destroy()]);
});

describe('the number of a line', () => {
  it('the financial year of India runs April to March', () => {
    expect(finYearOf('2026-12-03')).toBe('2026-27');
    expect(finYearOf('2027-03-31')).toBe('2026-27');
    expect(finYearOf('2027-04-01')).toBe('2027-28');
    expect(finYearOf('2100-01-15')).toBe('2099-00');
    expect(numberOf('inward', '2026-27', 7)).toBe('IN/2026-27/0007');
    expect(numberOf('outward', '2026-27', 12345)).toBe('OUT/2026-27/12345');
  });

  it('each register counts by itself, from 1, in the order the lines are written', async () => {
    const first = await inward();
    const second = await inward({ party: 'UGC', subject: 'Annual return' }, PERSON.suresh);
    const out = await as(PERSON.babu).post('/register', {
      direction: 'outward',
      businessId: BUSINESS.uni.id,
      entryDate: '2026-11-11',
      party: 'UGC',
      subject: 'Reply to the annual return',
      mode: 'courier',
      theirRef: 'AWB 7781',
    });

    expect(first.status).toBe(201);
    expect(first.body).toMatchObject({
      number: 'IN/2026-27/0001',
      direction: 'inward',
      party: 'The Registrar',
      modeLabel: 'By post',
      entryDate: '2026-11-10',
      revision: null,
      struck: null,
    });
    expect((second.body as Line).number).toBe('IN/2026-27/0002');
    expect((out.body as Line).number).toBe('OUT/2026-27/0001');
  });

  it('two people entering at the same moment get two numbers', async () => {
    const both = await Promise.all([
      inward({ subject: 'At once, one' }),
      inward({ subject: 'At once, two' }, PERSON.suresh),
    ]);

    expect(both.map((res) => res.status)).toEqual([201, 201]);
    expect(both.map((res) => (res.body as Line).number).sort()).toEqual([
      'IN/2026-27/0003',
      'IN/2026-27/0004',
    ]);
  });

  it('a line refused takes no number: the next line gets it', async () => {
    expect(no(await inward({ entryDate: '2026-11-12' }))).toEqual([
      400,
      'DATE_AHEAD',
      'That day has not come yet. Give the day the paper came or went.',
    ]);
    expect((await inward({ party: ' ' })).status).toBe(400);
    expect((await inward({ mode: 'pigeon' })).status).toBe(400);
    expect((await inward({ businessId: undefined })).status).toBe(400);

    expect(((await inward({ subject: 'After the refusals' })).body as Line).number).toBe(
      'IN/2026-27/0005',
    );
  });

  it('a new financial year starts again from 1', async () => {
    clock.set(new Date('2027-04-01T10:00:00+05:30'));
    const next = await inward({
      entryDate: '2027-03-30',
      subject: 'Came in March, entered in April',
    });
    clock.set(NOW);

    expect((next.body as Line).number).toBe('IN/2027-28/0001');
    expect(column(await list('?year=2027-28'), 'number')).toEqual(['IN/2027-28/0001']);
  });
});

describe('who may write in the register, and who may read it', () => {
  it('the Chairman reads it like everyone (writing too, since 6 Dec); the admin does neither', async () => {
    expect((await list('', PERSON.drIyer)).status).toBe(200);
    expect((await list('', PERSON.msFarah)).status).toBe(403);
    expect((await inward({}, PERSON.msFarah)).status).toBe(403);
    expect((await went(rev1, {}, PERSON.msFarah)).status).toBe(403);
  });

  it('a line of a limited Business shows only to the people named for it', async () => {
    const res = await inward(
      { businessId: BUSINESS.family.id, party: 'The family auditor', subject: 'Family accounts' },
      PERSON.kiran,
    );
    expect(res.status).toBe(201);

    expect(column(await list('?q=family', PERSON.kiran), 'party')).toEqual(['The family auditor']);
    expect(column(await list('?q=family', PERSON.drIyer), 'party')).toEqual(['The family auditor']);
    expect(column(await list('?q=family', PERSON.suresh), 'party')).toEqual([]);
    // To someone not named, the Business is not there to write under, and the line is not there to change.
    expect(no(await inward({ businessId: BUSINESS.family.id }, PERSON.suresh))).toEqual([
      404,
      'NOT_FOUND',
      'There is no such Business.',
    ]);
    const id = (res.body as Line).id;
    expect(no(await as(PERSON.suresh).patch(`/register/${id}`, { keptAt: 'Almirah 2' }))).toEqual([
      404,
      'NOT_FOUND',
      'There is no such line in the register.',
    ]);
    // Kiran is named for the family only: the rest of the register is not hers to read.
    expect(column(await list('', PERSON.kiran), 'party')).toEqual(['The family auditor']);
  });

  it('a line about a paper of the Confidential room shows only to the people named for that room', async () => {
    const secret = await file('term sheet.pdf', '%PDF term sheet', {
      title: 'Term sheet',
      room: 'confidential',
    });
    const res = await inward({
      businessId: undefined,
      documentId: secret,
      party: 'The investor',
      subject: 'Term sheet',
    });

    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ confidential: true, documentId: secret });
    expect(column(await list('?q=investor'), 'party')).toEqual(['The investor']);
    expect(column(await list('?q=investor', PERSON.suresh), 'party')).toEqual([]);
    expect(column(await list('?q=term', PERSON.suresh), 'subject')).toEqual([]);
    expect(
      no(
        await as(PERSON.anand).post(`/register/${(res.body as Line).id}/strike`, {
          reason: 'Looking',
        }),
      ),
    ).toEqual([404, 'NOT_FOUND', 'There is no such line in the register.']);
    // And a paper the person may not see cannot be named on a line.
    expect(no(await inward({ businessId: undefined, documentId: secret }, PERSON.suresh))).toEqual([
      404,
      'NOT_FOUND',
      'There is no such paper.',
    ]);
  });

  it('a line about a paper goes in under the paper’s own Business', async () => {
    expect(no(await inward({ businessId: BUSINESS.trust.id, documentId: letter }))).toEqual([
      400,
      'OTHER_BUSINESS',
      'This paper is filed under Sunrise University. The line goes in under the same Business.',
    ]);
  });

  it('a pass from another office or another organisation reads none of it', async () => {
    expect(column(await list('', PERSON.ravi), 'number')).toEqual([]);
    expect((await went(rev1, {}, PERSON.ravi)).status).toBe(404);
  });

  it('the list is paged and can be narrowed', async () => {
    const page = await list('?direction=inward&year=2026-27&pageSize=2&page=1');
    expect(page.body).toMatchObject({ page: 1, pageSize: 2 });
    expect((page.body as { total: number }).total).toBeGreaterThan(2);
    expect(column(await list('?direction=outward&q=awb'), 'number')).toEqual(['OUT/2026-27/0001']);
    expect(column(await list('?q=100%25'), 'number')).toEqual([]);
    expect((await list('?pageSize=500')).status).toBe(400);
    expect((await list('?order=party')).status).toBe(400);
  });
});

describe('where each final went', () => {
  it('recording it writes the outward line by itself, under that stamped copy', async () => {
    const res = await went(rev1, { takenBy: 'Babu', proof: 'Office copy with the Received stamp' });

    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      number: 'OUT/2026-27/0002',
      direction: 'outward',
      party: 'The bank, loans desk',
      subject: 'Loan request letter',
      revision: '1',
      takenBy: 'Babu',
      documentId: letter,
    });
    const seen = await card(letter);
    expect(
      seen.revisions[0]?.went.map((line) => [line.number, line.party, line.enteredBy.name]),
    ).toEqual([['OUT/2026-27/0002', 'The bank, loans desk', 'Babu']]);
    expect(seen.holders).toEqual([
      {
        receiver: 'The bank, loans desk',
        holds: '1',
        since: '2026-11-11',
        number: 'OUT/2026-27/0002',
        behind: false,
      },
    ]);
    const history = await as(PERSON.anand).get(`/history?recordId=${letter}`);
    expect((history.body as { rows: { change: { went?: string } }[] }).rows[0]?.change.went).toBe(
      'OUT/2026-27/0002',
    );
  });

  it('it cannot have gone before it was stamped, nor on a day that has not come', async () => {
    expect(no(await went(rev1, { sentOn: '2026-11-10' }))).toEqual([
      400,
      'BEFORE_THE_STAMP',
      'Rev 1 was stamped on 2026-11-11. It cannot have gone out before that day.',
    ]);
    expect(no(await went(rev1, { sentOn: '2026-11-12' }))[1]).toBe('DATE_AHEAD');
  });

  it('what the receiver answers later is added to the line; nothing else of it changes', async () => {
    const [line] = (await card(letter)).revisions[0]?.went ?? [];
    const id = line?.id ?? '';

    const added = await as(PERSON.suresh).patch(`/register/${id}`, { theirRef: 'Inward no. 3321' });
    expect(added.status).toBe(200);
    expect(added.body).toMatchObject({
      theirRef: 'Inward no. 3321',
      party: 'The bank, loans desk',
    });
    expect(
      (await as(PERSON.suresh).patch(`/register/${id}`, { party: 'Another bank' })).status,
    ).toBe(400);
    expect((await as(PERSON.suresh).patch(`/register/${id}`, {})).status).toBe(400);
    // The same thing again changes nothing, and writes no second row in the history.
    const before = await as(PERSON.anand).get(`/history?recordId=${id}`);
    await as(PERSON.suresh).patch(`/register/${id}`, { theirRef: 'Inward no. 3321' });
    const after = await as(PERSON.anand).get(`/history?recordId=${id}`);
    expect((after.body as { total: number }).total).toBe((before.body as { total: number }).total);
    expect((after.body as { total: number }).total).toBe(1);
  });

  it('a copy that has gone out cannot be withdrawn', async () => {
    expect(
      no(await as(PERSON.babu).post(`/revisions/${rev1}/withdraw`, { reason: 'Wrong date' })),
    ).toEqual([
      409,
      'ALREADY_WENT',
      'This copy has gone out: The bank, loans desk holds it (OUT/2026-27/0002). It cannot be taken back here. Mark a correction Final and send that.',
    ]);
    expect((await card(letter)).currentRevision).toBe('1');
  });

  it('after a newer final, whoever still holds the old one is flagged, until the new one goes to them', async () => {
    await save(letter, 'letter two', 'Loan request letter.docx');
    const rev2 = await press(letter, 'revision', 'Amount revised');

    let seen = await card(letter);
    expect(seen.holders).toMatchObject([
      { receiver: 'The bank, loans desk', holds: '1', behind: true },
    ]);

    await went(rev2, { receiver: 'the bank,  LOANS desk' });
    await went(rev2, { receiver: 'The guarantor', mode: 'email' });
    seen = await card(letter);
    expect(seen.holders.map((each) => [each.receiver, each.holds, each.behind])).toEqual([
      ['the bank, LOANS desk', '2', false],
      ['The guarantor', '2', false],
    ]);
    expect(seen.revisions.map((each) => [each.label, each.went.length])).toEqual([
      ['2', 2],
      ['1', 1],
    ]);
  });

  it('a withdrawn copy went nowhere', async () => {
    const other = await file('note.docx', 'note one', { title: 'Note to the bank' });
    const rev = await press(other, 'revision', 'First');
    await as(PERSON.babu).post(`/revisions/${rev}/withdraw`, { reason: 'Stamped too early' });

    expect(no(await went(rev))).toEqual([
      409,
      'WITHDRAWN',
      'This stamped copy was withdrawn, so it did not go anywhere. Record it under the copy that went.',
    ]);
  });
});

describe('a wrong line is struck, never removed', () => {
  it('whoever wrote it strikes it, with a reason; it keeps its number and frees the copy', async () => {
    const other = await file('cover.docx', 'cover one', { title: 'Cover letter' });
    const rev = await press(other, 'revision', 'First');
    const line = (await went(rev, { receiver: 'Wrong bank' })).body as Line;

    expect((await as(PERSON.babu).post(`/register/${line.id}/strike`, {})).status).toBe(400);
    // Anyone but the admin may strike it (Sri, 6 Dec); the admin may not.
    expect(
      (await as(PERSON.msFarah).post(`/register/${line.id}/strike`, { reason: 'Not mine' })).status,
    ).toBe(403);
    const struck = await as(PERSON.babu).post(`/register/${line.id}/strike`, {
      reason: 'It never left the office',
    });
    expect(struck.status).toBe(200);
    expect(struck.body).toMatchObject({
      number: line.number,
      struck: { reason: 'It never left the office' },
    });

    // It stays in the register, struck; the card no longer says the copy went; the next line gets a new number.
    const inList = (await list(`?documentId=${other}`)).body as { rows: Line[] };
    expect(inList.rows.map((each) => [each.number, each.struck?.reason])).toEqual([
      [line.number, 'It never left the office'],
    ]);
    const seen = await card(other);
    expect(seen.revisions[0]?.went).toEqual([]);
    expect(seen.holders).toEqual([]);
    expect(no(await as(PERSON.babu).patch(`/register/${line.id}`, { proof: 'x' }))[1]).toBe(
      'STRUCK',
    );
    const again = await as(PERSON.babu).post(`/register/${line.id}/strike`, { reason: 'Twice' });
    expect((again.body as Line).struck?.reason).toBe('It never left the office');
    expect(
      (await as(PERSON.babu).post(`/revisions/${rev}/withdraw`, { reason: 'Never sent' })).status,
    ).toBe(200);
    const next = (await inward({ direction: 'outward', subject: 'The next one' })).body as Line;
    expect(Number(next.number.slice(-4))).toBe(Number(line.number.slice(-4)) + 1);
  });

  it('the records owner strikes any line', async () => {
    const line = (await inward({ subject: 'Entered twice' }, PERSON.suresh)).body as Line;

    const struck = await as(PERSON.anand).post(`/register/${line.id}/strike`, {
      reason: 'Entered twice',
    });

    expect(struck.status).toBe(200);
    expect((struck.body as Line).struck?.reason).toBe('Entered twice');
  });

  it('the database itself keeps a line from being removed or rewritten', async () => {
    await expect(
      db.transaction(async (tx) => {
        await tx.raw(`select set_config('app.org_id', ?, true)`, [PERSON.babu.orgId]);
        await tx.raw(`select set_config('app.campus_id', ?, true)`, [PERSON.babu.campusId]);
        await tx.raw(`select set_config('app.campus_scope', 'SINGLE', true)`);
        await tx.withSchema('office').table('register_entries').delete();
      }),
    ).rejects.toThrow(/permission denied/);
    await expect(
      db.withSchema('office').table('register_entries').update({ party: 'Someone else' }),
    ).rejects.toThrow(/permission denied/);
    await expect(
      db.withSchema('office').table('register_entries').update({ number: 'IN/2026-27/9999' }),
    ).rejects.toThrow(/permission denied/);
  });

  it('nothing new goes in under a closed Business', async () => {
    await as(PERSON.anand).post(`/businesses/${BUSINESS.co.id}/close`, { reason: 'Wound up' });
    const res = await inward({ businessId: BUSINESS.co.id });
    await as(PERSON.anand).post(`/businesses/${BUSINESS.co.id}/reopen`, {});

    expect(no(res)[1]).toBe('BUSINESS_CLOSED');
  });
});

describe('walk, 10 Dec: a person with a role named for a limited Business', () => {
  const ANAND_WHOLE_OFFICE = '0a500000-0000-4000-8000-000000000001';
  const ANAND_FAMILY = '0a500000-0000-4000-8000-000000000008';
  const line = (role: string) =>
    office(db, { clock }).as(PERSON.anand, clock.now()).post(
      '/register',
      {
        direction: 'inward',
        businessId: BUSINESS.family.id,
        entryDate: '2026-11-10',
        party: 'The insurer',
        subject: 'Family policy renewal',
        mode: 'post',
      },
      role,
    );

  it('working in another role, is told to switch role, not that the Business does not exist', async () => {
    expect(no(await line(ANAND_WHOLE_OFFICE))).toEqual([
      403,
      'WRONG_ROLE',
      'The role you are working in cannot do this here. If another of your roles can, switch to it and try again.',
    ]);
    expect((await line(ANAND_FAMILY)).status).toBe(201);
  });

  it('someone with no role for it still gets "no such Business"', async () => {
    const res = await as(PERSON.babu).post('/register', {
      direction: 'inward',
      businessId: BUSINESS.family.id,
      entryDate: '2026-11-10',
      party: 'The insurer',
      subject: 'Family policy renewal',
      mode: 'post',
    });
    expect(no(res)).toEqual([404, 'NOT_FOUND', 'There is no such Business.']);
  });
});
