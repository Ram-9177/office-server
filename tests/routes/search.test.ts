import type { Knex } from 'knex';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BUSINESS, MATTER } from '../../src/db/seeds/businesses';
import { PERSON } from '../../src/db/seeds/people-and-structure';
import { resetDatabase } from '../../src/db/setup';
import { makeDocx } from '../../src/text/extract';
import { adminOfTestDb, appOfTestDb } from '../db/support';
import { column, headOfficeVault, no, office } from '../support/office';
import { clockAt } from '../support/passes';

let admin: Knex;
let db: Knex;
type Person = Parameters<ReturnType<typeof office>['as']>[0];
const clock = clockAt();
const as = (person: Person) => office(db, { clock }).as(person, clock.now());

interface Hit {
  id: string;
  title: string;
  snippet: string | null;
  business: { code: string };
  matter: { title: string };
  status: string;
}
interface Results {
  total: number;
  rows: Hit[];
  register: { total: number; rows: { number: string; party: string }[] };
}
const search = async (q: string, person: Person = PERSON.babu, more = '') =>
  (await as(person).get(`/search?q=${encodeURIComponent(q)}${more}`)).body as Results;
const titles = async (q: string, person: Person = PERSON.babu) =>
  (await search(q, person)).rows.map((each) => each.title);

async function file(
  name: string,
  bytes: Buffer | string,
  tags: { matterId?: string; title: string; room?: string; party?: string; refNo?: string },
  person: Person = PERSON.babu,
): Promise<string> {
  const arrival = (await as(person).drop(name, bytes)).body as { id: string };
  const res = await as(person).post(`/inbox/${arrival.id}/file`, {
    matterId: MATTER.banking.id,
    room: 'working',
    docType: 'letter',
    ...tags,
  });
  if (res.status !== 201) throw new Error(`Not filed: ${JSON.stringify(res.body)}`);
  return (res.body as { id: string }).id;
}
const words = async (id: string, person: Person = PERSON.babu) =>
  ((await as(person).get(`/documents/${id}`)).body as { text: { state: string; says: string } })
    .text;

let loan: string;
let dpr: string;
beforeAll(async () => {
  admin = adminOfTestDb();
  db = appOfTestDb();
  await resetDatabase(admin);
  loan = await file(
    'loan.docx',
    makeDocx([
      'To the Branch Manager',
      'We request a term loan of twelve crore for the new hostel block.',
      'The moratorium we seek is eighteen months.',
    ]),
    { title: 'Loan request letter', party: 'State Bank', refNo: 'SRU/FIN/2026/114' },
  );
  dpr = await file(
    'dpr.docx',
    makeDocx(['Detailed project report', 'Estimated cost of construction and furniture.']),
    { title: 'Hostel Block DPR', matterId: MATTER.hostelDpr.id },
  );
  await file('scan.pdf', '%PDF-1.7 moratorium inside a scan', {
    title: 'Sanction letter from the bank',
    room: 'records',
  });
});
afterAll(async () => {
  await Promise.all([admin.destroy(), db.destroy()]);
});

describe('what is found', () => {
  it('a paper by the words inside its file, with the place they were found', async () => {
    const found = await search('moratorium');

    expect(found.total).toBe(1);
    expect(found.rows[0]).toMatchObject({
      id: loan,
      title: 'Loan request letter',
      business: { code: 'SRU' },
      matter: { title: 'Banking' },
      status: 'draft',
    });
    expect(found.rows[0]?.snippet).toContain('⟦moratorium⟧');
    expect(found.rows[0]?.snippet).toContain('eighteen months');
  });

  it('by its title, its party and its reference number; a title match comes first', async () => {
    expect(await titles('hostel')).toEqual(['Hostel Block DPR', 'Loan request letter']);
    expect(await titles('state bank')).toEqual(['Loan request letter']);
    expect(await titles('FIN/2026/114')).toEqual(['Loan request letter']);
    expect(await titles('sanct')).toEqual(['Sanction letter from the bank']);
    // A paper found by its title alone shows no place inside the file.
    expect((await search('sanct')).rows[0]?.snippet).toBeNull();
  });

  it('a paper with the word in its title comes before one that only says it often inside', async () => {
    await file('often.txt', 'narwhal '.repeat(400), { title: 'Notes of the meeting' });
    await file('titled.txt', 'Nothing about it inside.', { title: 'Narwhal' });

    expect(await titles('narwhal')).toEqual(['Narwhal', 'Notes of the meeting']);
    // Even when the title only holds the letters, inside a longer word.
    await file('inside.txt', 'axolotl axolotl axolotl', { title: 'Minutes of the board' });
    await file('ledger.txt', 'Figures.', { title: 'Axolotlbook 2026' });
    expect(await titles('axolotl')).toEqual(['Axolotlbook 2026', 'Minutes of the board']);
  });

  it('words in any form and any order; a phrase in quotes; a word left out with a minus', async () => {
    expect(await titles('hostels loans')).toEqual(['Loan request letter']);
    expect(await titles('"term loan"')).toEqual(['Loan request letter']);
    expect(await titles('"loan term"')).toEqual([]);
    expect(await titles('hostel -loan')).toEqual(['Hostel Block DPR']);
    expect(await titles('zebra')).toEqual([]);
  });

  it('a kind of file with no reader yet is found by its title only, and its card says so', async () => {
    expect(await titles('scan')).toEqual([]);
    expect(await words(loan)).toEqual({
      state: 'read',
      chars: expect.any(Number) as number,
      says: 'The words inside this file are searched.',
    });
    const pdf = (await search('sanction')).rows[0]?.id ?? '';
    expect((await words(pdf)).says).toBe(
      'The words inside this kind of file are not read yet. Its title and tags are searched.',
    );
  });

  it('what is typed is never run as a command: marks and signs are just letters', async () => {
    for (const q of [
      "'; drop table office.documents; --",
      '100%',
      'a_b',
      '((',
      '""',
      '& | !',
      '<b>',
    ]) {
      const res = await as(PERSON.babu).get(`/search?q=${encodeURIComponent(q)}`);
      expect(res.status, q).toBe(200);
    }
    expect(await titles('%%')).toEqual([]);
    expect(await titles('lo_n')).toEqual([]);
    expect((await as(PERSON.babu).get('/search?q=a')).status).toBe(400);
    expect((await as(PERSON.babu).get('/search')).status).toBe(400);
    expect((await as(PERSON.babu).get('/search?q=loan&order=title')).status).toBe(400);
  });

  it('the lines of the registers that match come with it', async () => {
    await as(PERSON.babu).post('/register', {
      direction: 'inward',
      businessId: BUSINESS.uni.id,
      entryDate: '2026-11-10',
      party: 'State Bank',
      subject: 'Sanction of the hostel loan',
      mode: 'post',
    });

    const found = await search('sanction');

    expect(found.register.total).toBe(1);
    expect(found.register.rows[0]).toMatchObject({
      number: 'IN/2026-27/0001',
      party: 'State Bank',
    });
    expect(found.rows.map((each) => each.title)).toEqual(['Sanction letter from the bank']);
  });

  it('the results are paged, and can be kept to one Business', async () => {
    const page = (await as(PERSON.babu).get('/search?q=hostel&pageSize=1&page=2')).body as Results;
    expect(page.total).toBe(2);
    expect(page.rows.map((each) => each.title)).toEqual(['Loan request letter']);
    // A page past the last one: no rows, and still the right count.
    const past = (await as(PERSON.babu).get('/search?q=hostel&pageSize=1&page=9')).body as Results;
    expect([past.total, past.rows.length]).toEqual([2, 0]);
    expect((await search('hostel', PERSON.babu, `&businessId=${BUSINESS.trust.id}`)).total).toBe(0);
  });
});

describe('the words follow the file', () => {
  it('a new version is searched at once, and the old words no longer are', async () => {
    await as(PERSON.babu).upload(
      `/documents/${dpr}/versions?name=dpr.docx`,
      makeDocx(['Detailed project report', 'A basement for parking was added.']),
    );

    expect(await titles('basement')).toEqual(['Hostel Block DPR']);
    expect(await titles('furniture')).toEqual([]);
  });

  it('what Word saved on the shared account is searched after the next look', async () => {
    const paper = await db.transaction(async (tx) => {
      await tx.raw(`select set_config('app.org_id', ?, true)`, [PERSON.babu.orgId]);
      await tx.raw(`select set_config('app.campus_id', ?, true)`, [PERSON.babu.campusId]);
      await tx.raw(`select set_config('app.campus_scope', 'SINGLE', true)`);
      return tx
        .withSchema('office')
        .table('documents')
        .where('id', dpr)
        .first<{ vault_item_id: string }>();
    });
    await headOfficeVault().save(
      paper?.vault_item_id ?? '',
      makeDocx(['Detailed project report', 'The lift shaft was moved.']),
      clock.now(),
    );
    expect(await titles('shaft')).toEqual([]);

    const looked = await as(PERSON.babu).post('/inbox/look', {});

    expect(looked.body).toMatchObject({ versions: 1, read: 1 });
    expect(await titles('shaft')).toEqual(['Hostel Block DPR']);
    expect(((await as(PERSON.babu).post('/inbox/look', {})).body as { read: number }).read).toBe(0);
  });

  it('a file that cannot be read does not stop the filing: it is found by its title', async () => {
    const id = await file('broken.docx', 'not really a Word file', { title: 'Broken upload' });

    expect((await words(id)).state).toBe('failed');
    expect(await titles('broken')).toEqual(['Broken upload']);
  });

  it('a deleted draft is not found', async () => {
    const id = await file('gone.txt', 'ephemeral quokka note', { title: 'Scratch note' });
    expect(await titles('quokka')).toEqual(['Scratch note']);

    await as(PERSON.babu).post(`/documents/${id}/remove`, { reason: 'Not needed' });

    expect(await titles('quokka')).toEqual([]);
    expect(await titles('scratch')).toEqual([]);
  });
});

describe('a person finds only what they may open', () => {
  let secret: string;
  beforeAll(async () => {
    secret = await file('terms.txt', 'The investor asks for a pangolin clause.', {
      title: 'Term sheet',
      room: 'confidential',
    });
    await file(
      'family.txt',
      'The pangolin trust deed of the family.',
      { title: 'Family deed', matterId: MATTER.familyGeneral.id },
      PERSON.kiran,
    );
  });

  it('the Confidential room: only the people named for it, by words or by title', async () => {
    expect((await search('pangolin')).rows.map((each) => each.id)).toEqual([secret]);
    expect(await titles('pangolin', PERSON.suresh)).toEqual([]);
    expect(await titles('term sheet', PERSON.suresh)).toEqual([]);
    expect((await search('pangolin', PERSON.suresh)).total).toBe(0);
  });

  it('a limited Business: only the people named, and the Chairman', async () => {
    expect(await titles('pangolin', PERSON.kiran)).toEqual(['Family deed']);
    expect((await titles('pangolin', PERSON.drIyer)).sort()).toEqual(['Family deed', 'Term sheet']);
    expect(await titles('family deed', PERSON.anand)).toEqual(['Family deed']);
    expect(await titles('family deed', PERSON.suresh)).toEqual([]);
    // Kiran is named for the family only: nothing of the rest of the office.
    expect(await titles('hostel', PERSON.kiran)).toEqual([]);
  });

  it('a line of the register of a limited Business stays with the people named', async () => {
    await as(PERSON.kiran).post('/register', {
      direction: 'inward',
      businessId: BUSINESS.family.id,
      entryDate: '2026-11-10',
      party: 'The okapi auditor',
      subject: 'Family accounts',
      mode: 'hand',
    });

    expect((await search('okapi', PERSON.kiran)).register.total).toBe(1);
    expect((await search('okapi', PERSON.drIyer)).register.total).toBe(1);
    expect((await search('okapi', PERSON.suresh)).register.total).toBe(0);
  });

  it('the admin does not search the papers; another office finds nothing of this one', async () => {
    expect(no(await as(PERSON.msFarah).get('/search?q=hostel'))[0]).toBe(403);
    expect(column(await as(PERSON.ravi).get('/search?q=hostel'), 'title')).toEqual([]);
  });

  it('a line of the register about a Confidential paper stays with the people named', async () => {
    await as(PERSON.babu).post('/register', {
      direction: 'inward',
      documentId: secret,
      entryDate: '2026-11-10',
      party: 'The pangolin investor',
      subject: 'Term sheet',
      mode: 'hand',
    });

    expect((await search('pangolin')).register.total).toBe(1);
    expect((await search('pangolin', PERSON.suresh)).register.total).toBe(0);
  });
});
