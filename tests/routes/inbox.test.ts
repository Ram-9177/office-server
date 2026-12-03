import type { Knex } from 'knex';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BUSINESS, MATTER } from '../../src/db/seeds/businesses';
import { PERSON } from '../../src/db/seeds/people-and-structure';
import { resetDatabase } from '../../src/db/setup';
import { fingerprintOf } from '../../src/vault';
import { adminOfTestDb, appOfTestDb } from '../db/support';
import { column, headOfficeVault, no, office } from '../support/office';
import { NOW } from '../support/passes';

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

type Person = Parameters<ReturnType<typeof office>['as']>[0];
const as = (person: Person) => office(db).as(person);
const vault = headOfficeVault;
interface Arrival {
  id: string;
  name: string;
  state: string;
  suggested: Record<string, string>;
  arrivedBy: { name: string } | null;
  source: string;
  documentId: string | null;
}
const drop = async (name: string, text: string, person: Person = PERSON.babu) =>
  (await as(person).drop(name, text)).body as Arrival;
const form = (more: object = {}) => ({
  matterId: MATTER.hostelDpr.id,
  room: 'working',
  title: 'Hostel Block DPR',
  docType: 'dpr',
  ...more,
});
const waiting = async (person: Person = PERSON.babu) => column(await as(person).get('/inbox'));

describe('dropping a file into the Inbox', () => {
  it("takes the file as it is, keeps the name it came with, and offers tags: the plan's first example", async () => {
    const res = await as(PERSON.babu).drop('SRU hostel DPR final v3.docx', 'the DPR, third draft');

    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      name: 'SRU hostel DPR final v3.docx',
      ext: 'docx',
      size: 20,
      source: 'upload',
      arrivedAt: NOW.toISOString(),
      arrivedBy: { id: PERSON.babu.id },
      state: 'waiting',
      suggested: { title: 'Hostel DPR', businessId: BUSINESS.uni.id },
      documentId: null,
    });
    const kept = await vault().find({
      room: 'inbox',
      folder: '',
      name: 'SRU hostel DPR final v3.docx',
    });
    expect(kept?.fingerprint).toBe(fingerprintOf(Buffer.from('the DPR, third draft')));
  });

  it('the whole office sees what is waiting, newest first, with who dropped it; the admin and the Chairman do not', async () => {
    await drop('Document1.docx', 'a letter with no name yet', PERSON.suresh);
    const res = await as(PERSON.suresh).get('/inbox');

    expect(column(res)).toEqual(['Document1.docx', 'SRU hostel DPR final v3.docx']);
    expect((res.body as { rows: Arrival[] }).rows[0]).toMatchObject({
      arrivedBy: { name: 'Suresh' },
      suggested: {},
    });
    expect((await as(PERSON.msFarah).get('/inbox')).status).toBe(403);
    expect((await as(PERSON.drIyer).get('/inbox')).status).toBe(403);
    expect(await waiting(PERSON.meena)).toEqual([]);
  });

  it('the same file is not taken twice, whatever name it comes under', async () => {
    expect(
      no(await as(PERSON.suresh).drop('copy of the dpr.docx', 'the DPR, third draft')),
    ).toEqual([
      409,
      'ALREADY_IN_INBOX',
      'This same file is already waiting in the Inbox, as "SRU hostel DPR final v3.docx". It was not added again.',
    ]);
    expect(
      await vault().find({ room: 'inbox', folder: '', name: 'copy of the dpr.docx' }),
    ).toBeUndefined();
  });

  it('two different files with one name both wait: the second is kept beside the first', async () => {
    const second = await drop('Document1.docx', 'another letter altogether');

    expect(second.name).toBe('Document1.docx');
    expect(
      await vault().find({ room: 'inbox', folder: '', name: 'Document1 ~2.docx' }),
    ).toBeDefined();
    await as(PERSON.babu).post(`/inbox/${second.id}/remove`, { reason: 'Only a test of names' });
  });

  it('a program is not a paper, and an empty file is not a file', async () => {
    expect(no(await as(PERSON.babu).drop('setup.exe', 'MZ'))).toEqual([
      400,
      'NOT_A_PAPER',
      "A .exe file is a program, not a paper. It is not kept in the office's files.",
    ]);
    expect((await as(PERSON.babu).drop('empty.docx', '')).status).toBe(400);
    expect(
      no(await as(PERSON.babu).post('/inbox/files?name=a.txt', { text: 'not bytes' })),
    ).toEqual([400, 'INVALID_INPUT', 'Attach a file. It is sent as it is, not as text.']);
    expect(no(await as(PERSON.babu).post('/inbox/files', {}))[0]).toBe(400);
  });

  it('a name that comes with its folder keeps only the name', async () => {
    const res = await drop(
      'C:\\Users\\office\\Desktop\\bank reply 12-11-26 (2).pdf',
      '%PDF bank reply',
    );

    expect(res.name).toBe('bank reply 12-11-26 (2).pdf');
    expect(res.suggested).toEqual({ title: 'Bank reply', docDate: '2026-11-12' });
  });

  it('offers a Business only to someone who may file under it: a limited one is not given away by its code', async () => {
    const byBabu = await drop('FH land papers.docx', 'land papers of the family');
    expect(byBabu.suggested).toEqual({ title: 'FH land papers' });
    await as(PERSON.babu).post(`/inbox/${byBabu.id}/remove`, {
      reason: 'Only a test of what is offered',
    });

    const byKiran = await drop('FH share register.docx', 'the share register', PERSON.kiran);
    expect(byKiran.suggested).toEqual({ title: 'Share register', businessId: BUSINESS.family.id });
    await as(PERSON.kiran).post(`/inbox/${byKiran.id}/remove`, {
      reason: 'Only a test of what is offered',
    });
  });

  it('a waiting file can be opened before it is filed: it is handed over to be saved, never shown as a page', async () => {
    const [first] = ((await as(PERSON.babu).get('/inbox')).body as { rows: Arrival[] }).rows.filter(
      (row) => row.name.startsWith('SRU'),
    );
    const res = await as(PERSON.suresh).fetch(`/inbox/${first?.id}/content`);

    expect(res.status).toBe(200);
    expect((res.body as Buffer).toString()).toBe('the DPR, third draft');
    expect(res.headers['content-disposition']).toContain(
      'attachment; filename="SRU hostel DPR final v3.docx"',
    );
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect((await as(PERSON.msFarah).fetch(`/inbox/${first?.id}/content`)).status).toBe(403);
  });
});

describe('filing a paper from the Inbox', () => {
  const dprArrival = async () =>
    ((await as(PERSON.babu).get('/inbox')).body as { rows: Arrival[] }).rows.find((row) =>
      row.name.startsWith('SRU'),
    ) as Arrival;

  it('a title that carries its state is refused: Final is a stamp', async () => {
    const { id } = await dprArrival();

    expect(
      no(await as(PERSON.babu).post(`/inbox/${id}/file`, form({ title: 'Hostel DPR final' }))),
    ).toEqual([
      400,
      'TITLE_HAS_STATE',
      'Leave "final" out of the title. Final is a stamp, not part of the name.',
    ]);
    expect(
      no(await as(PERSON.babu).post(`/inbox/${id}/file`, form({ title: 'Hostel DPR v3' })))[1],
    ).toBe('TITLE_HAS_STATE');
  });

  it('what is sent is checked: the Matter, the room, the kind of paper, the date', async () => {
    const { id } = await dprArrival();
    const send = (more: object) => as(PERSON.babu).post(`/inbox/${id}/file`, form(more));

    expect(no(await send({ room: 'inbox' }))[2]).toBe('Pick the room this paper goes to.');
    expect(no(await send({ docType: 'memo' }))[2]).toBe(
      'Pick what kind of paper it is from the list.',
    );
    expect(no(await send({ docDate: '12-11-2026' }))[2]).toBe(
      'Give the date of the paper as year-month-day.',
    );
    expect(no(await send({ title: ' ' }))[2]).toBe('Give the paper a title.');
    expect(no(await send({ matterId: MATTER.northGeneral.id }))[0]).toBe(404);
    expect((await send({ owner: 'me' })).status).toBe(400);
  });

  it('goes to its room and its Matter in one act: the file moves, the paper is made, the Inbox line is done', async () => {
    const arrival = await dprArrival();
    const res = await as(PERSON.babu).post(
      `/inbox/${arrival.id}/file`,
      form({ party: ' Sunrise  University ', docDate: '2026-11-10', refNo: 'SRU/DPR/07' }),
    );
    const paper = res.body as { id: string };

    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      businessId: BUSINESS.uni.id,
      matterId: MATTER.hostelDpr.id,
      room: 'working',
      title: 'Hostel Block DPR',
      ext: 'docx',
      fileName: 'Hostel Block DPR.docx',
      docType: 'dpr',
      docTypeLabel: 'DPR',
      status: 'draft',
      currentRevision: null,
      party: 'Sunrise University',
      docDate: '2026-11-10',
      refNo: 'SRU/DPR/07',
      summary: null,
      origin: 'upload',
      checked: true,
      size: 20,
    });
    // In the vault: under the Business's code and the Matter, by its title. Nothing is left in the Inbox.
    const filed = await vault().find({
      room: 'working',
      folder: 'SRU/Hostel Block DPR',
      name: 'Hostel Block DPR.docx',
    });
    expect(filed?.fingerprint).toBe(fingerprintOf(Buffer.from('the DPR, third draft')));
    expect(await vault().find({ room: 'inbox', folder: '', name: arrival.name })).toBeUndefined();
    expect(await waiting()).not.toContain(arrival.name);
    const done = (await as(PERSON.babu).get('/inbox?state=filed')).body as { rows: Arrival[] };
    expect(done.rows[0]).toMatchObject({ id: arrival.id, state: 'filed', documentId: paper.id });

    const card = await as(PERSON.suresh).get(`/documents/${paper.id}`);
    expect(card.body).toMatchObject({
      business: { code: 'SRU', name: 'Sunrise University' },
      matter: { id: MATTER.hostelDpr.id, title: 'Hostel Block DPR' },
      versions: [
        {
          n: 1,
          size: 20,
          savedAt: NOW.toISOString(),
          savedBy: { name: 'Babu' },
          note: 'As it arrived',
        },
      ],
    });
    const history = await as(PERSON.anand).get(`/history?recordId=${paper.id}`);
    expect((history.body as { rows: object[] }).rows).toMatchObject([
      {
        actor: { name: 'Babu' },
        act: 'office.inbox.file',
        recordType: 'document',
        business: { code: 'SRU' },
        change: {
          filedFrom: { name: 'SRU hostel DPR final v3.docx' },
          after: { title: 'Hostel Block DPR' },
        },
      },
    ]);
  });

  it('pressed twice, it is filed once', async () => {
    const done = (await as(PERSON.babu).get('/inbox?state=filed')).body as { rows: Arrival[] };

    expect(
      no(await as(PERSON.babu).post(`/inbox/${done.rows[0]?.id}/file`, form({ title: 'Again' }))),
    ).toEqual([409, 'ALREADY_DONE', 'This file has already been filed.']);
  });

  it('the same file dropped again is refused by naming the paper that holds it', async () => {
    expect(
      no(await as(PERSON.suresh).drop('dpr from pen drive.docx', 'the DPR, third draft')),
    ).toEqual([
      409,
      'ALREADY_FILED',
      'This same file is already filed: "Hostel Block DPR" in Hostel Block DPR, Sunrise University. It was not added again.',
    ]);
  });

  it('a second paper cannot take a title that is in the Matter already', async () => {
    const other = await drop('another dpr.docx', 'a different DPR');

    expect(
      no(
        await as(PERSON.babu).post(`/inbox/${other.id}/file`, form({ title: 'hostel block dpr' })),
      ),
    ).toEqual([
      409,
      'ALREADY_EXISTS',
      'A paper named "hostel block dpr" is already in this Matter. Open it, or give this one a different title.',
    ]);
    // The same title for another kind of file is another paper: the cost sheet beside the report.
    const sheet = await drop('costs.xlsx', 'cost sheet');
    expect((await as(PERSON.babu).post(`/inbox/${sheet.id}/file`, form())).status).toBe(201);
    await as(PERSON.babu).post(`/inbox/${other.id}/remove`, { reason: 'It was a test copy' });
  });

  it('nothing new is filed under a closed Matter or a closed Business', async () => {
    const arrival = await drop('late note.txt', 'a late note');
    const closed = (
      (
        await as(PERSON.babu).post(`/businesses/${BUSINESS.uni.id}/matters`, {
          title: 'Finished work',
        })
      ).body as { id: string }
    ).id;
    await as(PERSON.anand).post(`/matters/${closed}/close`, { reason: 'The work is finished' });

    expect(
      no(
        await as(PERSON.babu).post(
          `/inbox/${arrival.id}/file`,
          form({ matterId: closed, title: 'Late note' }),
        ),
      ),
    ).toEqual([
      409,
      'MATTER_NOT_OPEN',
      '"Finished work" is not open. Pick an open Matter, or ask the records owner to reopen it.',
    ]);
    await as(PERSON.babu).post(`/inbox/${arrival.id}/remove`, { reason: 'Not needed after all' });
  });
});

describe('who may file where', () => {
  it('a limited Business takes papers only from the people named; to the rest it is "no such"', async () => {
    const arrival = await drop('family deed.pdf', '%PDF the family deed');
    const toFamily = form({
      matterId: MATTER.familyGeneral.id,
      room: 'records',
      title: 'Family deed',
      docType: 'agreement',
    });

    expect(no(await as(PERSON.babu).post(`/inbox/${arrival.id}/file`, toFamily))[0]).toBe(404);
    // Anand holds a role for the whole office, and is named for the limited Business too.
    const filed = await as(PERSON.anand).post(`/inbox/${arrival.id}/file`, toFamily);
    expect(filed.status).toBe(201);
    expect(filed.body).toMatchObject({ room: 'records', status: 'record' });
    // Whoever cannot see it is told the file is filed, and not where.
    expect(no(await as(PERSON.babu).drop('deed again.pdf', '%PDF the family deed'))).toEqual([
      409,
      'ALREADY_FILED',
      'This same file is already filed, in a place you cannot open. It was not added again. Ask the records owner.',
    ]);
    expect(
      no(await as(PERSON.babu).get(`/documents/${(filed.body as { id: string }).id}`))[0],
    ).toBe(404);
  });

  it('the Confidential room takes a paper only from someone named for it, and shows it only to them', async () => {
    const arrival = await drop('salary revision.xlsx', 'salaries');
    const toConfidential = form({
      matterId: MATTER.coGeneral.id,
      room: 'confidential',
      title: 'Salary revision',
      docType: 'note',
    });

    expect(no(await as(PERSON.suresh).post(`/inbox/${arrival.id}/file`, toConfidential))).toEqual([
      403,
      'NOT_NAMED',
      'You are not named for the Confidential room, so you cannot file a paper there.',
    ]);
    const filed = await as(PERSON.babu).post(`/inbox/${arrival.id}/file`, toConfidential);
    const id = (filed.body as { id: string }).id;
    expect(filed.body).toMatchObject({ room: 'confidential', status: 'record' });

    const inMatter = `/matters/${MATTER.coGeneral.id}/documents`;
    expect(column(await as(PERSON.babu).get(inMatter), 'title')).toEqual(['Salary revision']);
    expect(column(await as(PERSON.drIyer).get(inMatter), 'title')).toEqual(['Salary revision']);
    expect(column(await as(PERSON.suresh).get(inMatter), 'title')).toEqual([]);
    expect(column(await as(PERSON.anand).get(inMatter), 'title')).toEqual([]);
    expect(no(await as(PERSON.suresh).get(`/documents/${id}`))).toEqual([
      404,
      'NOT_FOUND',
      'There is no such paper.',
    ]);
    expect((await as(PERSON.suresh).fetch(`/documents/${id}/content`)).status).toBe(404);
    expect(
      ((await as(PERSON.babu).fetch(`/documents/${id}/content`)).body as Buffer).toString(),
    ).toBe('salaries');
  });

  it('the Chairman and the admin file nothing; another office cannot touch this Inbox', async () => {
    const arrival = await drop('note for filing.txt', 'a note');

    expect(
      (await as(PERSON.drIyer).post(`/inbox/${arrival.id}/file`, form({ title: 'Note' }))).status,
    ).toBe(403);
    expect(
      (await as(PERSON.msFarah).post(`/inbox/${arrival.id}/file`, form({ title: 'Note' }))).status,
    ).toBe(403);
    expect(
      (await as(PERSON.meena).post(`/inbox/${arrival.id}/remove`, { reason: 'Not mine' })).status,
    ).toBe(404);
    expect((await as(PERSON.meena).fetch(`/inbox/${arrival.id}/content`)).status).toBe(404);
    expect((await as(PERSON.msFarah).drop('it.txt', 'from IT')).status).toBe(403);
    await as(PERSON.babu).post(`/inbox/${arrival.id}/remove`, { reason: 'A test note' });
  });
});

describe('a file kept private until it is filed', () => {
  it('someone named for one Business uses the Inbox through it: what he drops is his alone', async () => {
    const res = await as(PERSON.kiran).drop('FH board resolution.docx', 'resolved that');
    const mine = res.body as Arrival & { private: boolean };

    expect(res.status).toBe(201);
    expect(mine.private).toBe(true);
    expect(await waiting(PERSON.kiran)).toEqual(['FH board resolution.docx']);
    expect(await waiting(PERSON.babu)).not.toContain('FH board resolution.docx');
    expect(await waiting(PERSON.anand)).not.toContain('FH board resolution.docx');
    // To everyone else it is not there at all: not to open, not to file, not to remove.
    expect((await as(PERSON.babu).fetch(`/inbox/${mine.id}/content`)).status).toBe(404);
    expect(
      no(await as(PERSON.babu).post(`/inbox/${mine.id}/remove`, { reason: 'Not mine to see' }))[0],
    ).toBe(404);
    expect(
      no(await as(PERSON.anand).post(`/inbox/${mine.id}/file`, form({ title: 'Resolution' })))[0],
    ).toBe(404);
    // The same file dropped by someone else is refused without giving its name away.
    expect(no(await as(PERSON.babu).drop('found on the printer.docx', 'resolved that'))).toEqual([
      409,
      'ALREADY_IN_INBOX',
      'This same file is already waiting in the Inbox. It was not added again.',
    ]);

    const filed = await as(PERSON.kiran).post(
      `/inbox/${mine.id}/file`,
      form({
        matterId: MATTER.familyGeneral.id,
        room: 'records',
        title: 'Board resolution',
        docType: 'minutes',
      }),
    );
    expect(filed.status).toBe(201);
    expect(await waiting(PERSON.kiran)).toEqual([]);
    // He files into his own Business, and nowhere else.
    const second = (await as(PERSON.kiran).drop('note.txt', 'a note of his')).body as Arrival;
    expect(
      no(await as(PERSON.kiran).post(`/inbox/${second.id}/file`, form({ title: 'His note' })))[0],
    ).toBe(403);
    await as(PERSON.kiran).post(`/inbox/${second.id}/remove`, { reason: 'A test note' });
  });

  it('anyone may keep a file to themselves on its way in: a paper for the Confidential room', async () => {
    const mine = (
      await as(PERSON.babu).drop('appraisals.xlsx', 'appraisal marks', { private: true })
    ).body as Arrival;

    expect(await waiting(PERSON.babu)).toContain('appraisals.xlsx');
    expect(await waiting(PERSON.suresh)).not.toContain('appraisals.xlsx');
    expect((await as(PERSON.suresh).fetch(`/inbox/${mine.id}/content`)).status).toBe(404);
    const filed = await as(PERSON.babu).post(
      `/inbox/${mine.id}/file`,
      form({
        matterId: MATTER.coGeneral.id,
        room: 'confidential',
        title: 'Appraisals',
        docType: 'note',
      }),
    );
    expect(filed.status).toBe(201);
    expect((await as(PERSON.babu).drop('x.txt', 'x', { private: true })).body).toMatchObject({
      private: true,
    });
    expect((await as(PERSON.babu).post('/inbox/files?name=y.txt&private=maybe', {})).status).toBe(
      400,
    );
  });

  it('a person with no way into the Inbox at all is refused', async () => {
    expect((await as(PERSON.anil).drop('a.txt', 'a')).status).toBe(403);
    expect((await as(PERSON.anil).get('/inbox')).status).toBe(403);
  });
});

describe('removing a file that is not a paper', () => {
  it('needs a reason, takes the file out of the vault, and is in the history', async () => {
    const arrival = await drop('lunch menu.txt', 'idli, dosa');

    expect(no(await as(PERSON.babu).post(`/inbox/${arrival.id}/remove`, { reason: '' }))[2]).toBe(
      'Say in a few words why this file is not being filed.',
    );
    const res = await as(PERSON.babu).post(`/inbox/${arrival.id}/remove`, {
      reason: 'Not an office paper',
    });

    expect(res.body).toEqual({ id: arrival.id, state: 'removed' });
    expect(
      await vault().find({ room: 'inbox', folder: '', name: 'lunch menu.txt' }),
    ).toBeUndefined();
    expect(await waiting()).not.toContain('lunch menu.txt');
    expect(
      no(await as(PERSON.babu).post(`/inbox/${arrival.id}/file`, form({ title: 'Menu' }))),
    ).toEqual([409, 'ALREADY_DONE', 'This file has already been removed from the Inbox.']);
    const history = await as(PERSON.anand).get(`/history?recordId=${arrival.id}`);
    expect((history.body as { rows: { change: object }[] }).rows[0]?.change).toMatchObject({
      after: { state: 'removed', reason: 'Not an office paper' },
    });
    // Once removed, the same file may be dropped again: it is not waiting, and it was never filed.
    expect((await as(PERSON.babu).drop('lunch menu.txt', 'idli, dosa')).status).toBe(201);
  });
});

describe('files saved straight into the shared Microsoft account', () => {
  const SAVED = new Date('2026-11-11T08:30:00+05:30');
  const look = async (person: Person = PERSON.suresh) =>
    (await as(person).post('/inbox/look')).body as {
      arrived: number;
      changed: number;
      left: number;
    };

  it('a file Word saved into the Inbox folder arrives at the next look, with nobody named beside it', async () => {
    await look();
    const saved = await vault().put(
      { room: 'inbox', folder: '', name: 'Loan request letter to bank.docx' },
      Buffer.from('Dear Manager'),
      SAVED,
    );

    expect(await look()).toMatchObject({ arrived: 1, changed: 0, left: 0 });
    const row = ((await as(PERSON.babu).get('/inbox')).body as { rows: Arrival[] }).rows.find(
      (each) => each.name === 'Loan request letter to bank.docx',
    );
    expect(row).toMatchObject({
      source: 'sync',
      arrivedBy: null,
      arrivedAt: SAVED.toISOString(),
      suggested: { title: 'Loan request letter to bank' },
    });
    // Looking again takes nothing twice.
    expect(await look()).toMatchObject({ arrived: 0, changed: 0, left: 0 });

    // Saved again in Word before anyone filed it: the same line, with what the file is now.
    await vault().save(saved.itemId, Buffer.from('Dear Manager, we request'), NOW);
    expect(await look()).toMatchObject({ arrived: 0, changed: 1, left: 0 });

    const filed = await as(PERSON.babu).post(
      `/inbox/${row?.id}/file`,
      form({
        matterId: MATTER.banking.id,
        title: 'Loan request letter to bank',
        docType: 'letter',
      }),
    );
    expect(filed.status).toBe(201);
    expect(filed.body).toMatchObject({ origin: 'sync', size: 24 });
    const card = await as(PERSON.babu).get(`/documents/${(filed.body as { id: string }).id}`);
    expect((card.body as { versions: object[] }).versions).toMatchObject([{ n: 1, savedBy: null }]);
    // Its history in the vault came with it: both saves are there.
    const inVault = await vault().find({
      room: 'working',
      folder: 'SRU/Banking',
      name: 'Loan request letter to bank.docx',
    });
    expect(await vault().versions(inVault?.itemId ?? '')).toHaveLength(2);
  });

  it('a file taken out of the folder leaves the list; a twin of a filed paper is marked as the same', async () => {
    const gone = await vault().put(
      { room: 'inbox', folder: '', name: 'scratch.txt' },
      Buffer.from('scratch'),
      SAVED,
    );
    await vault().put(
      { room: 'inbox', folder: '', name: 'dpr once more.docx' },
      Buffer.from('the DPR, third draft'),
      SAVED,
    );
    expect(await look()).toMatchObject({ arrived: 2 });

    await vault().remove(gone.itemId);
    expect(await look()).toMatchObject({ arrived: 0, changed: 0, left: 1 });
    expect(await waiting()).not.toContain('scratch.txt');

    const twin = ((await as(PERSON.babu).get('/inbox')).body as { rows: Arrival[] }).rows.find(
      (each) => each.name === 'dpr once more.docx',
    );
    expect(twin?.suggested.sameAs).toBeDefined();
    expect(
      no(
        await as(PERSON.babu).post(`/inbox/${twin?.id}/file`, form({ title: 'DPR once more' })),
      )[1],
    ).toBe('ALREADY_FILED');
  });

  it('the same file saved twice under two names is one line in the Inbox', async () => {
    await look();
    await vault().put(
      { room: 'inbox', folder: '', name: 'agenda.docx' },
      Buffer.from('the agenda'),
      SAVED,
    );
    await vault().put(
      { room: 'inbox', folder: '', name: 'agenda - Copy.docx' },
      Buffer.from('the agenda'),
      SAVED,
    );

    expect(await look()).toMatchObject({ arrived: 1, changed: 0, left: 0 });
    expect((await waiting()).filter((name) => name.startsWith('agenda'))).toHaveLength(1);
  });

  it('only people who may add to the Inbox may look', async () => {
    expect((await as(PERSON.msFarah).post('/inbox/look')).status).toBe(403);
    expect((await as(PERSON.drIyer).post('/inbox/look')).status).toBe(403);
  });
});
