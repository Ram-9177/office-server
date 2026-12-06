import type { Knex } from 'knex';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BUSINESS, MATTER } from '../../src/db/seeds/businesses';
import { PERSON } from '../../src/db/seeds/people-and-structure';
import { resetDatabase } from '../../src/db/setup';
import { adminOfTestDb, appOfTestDb } from '../db/support';
import { column, headOfficeVault, no, office } from '../support/office';

let admin: Knex;
let db: Knex;
type Person = Parameters<ReturnType<typeof office>['as']>[0];
const as = (person: Person) => office(db).as(person);
const vault = headOfficeVault;
const inVault = (room: 'working' | 'records' | 'library', folder: string, name: string) =>
  vault().find({ room, folder, name });

/** Drops a file and files it, as Babu unless said. Gives the id of the paper. */
async function file(
  name: string,
  text: string,
  tags: { matterId: string; title: string; room?: string; docType?: string },
  person: Person = PERSON.babu,
): Promise<string> {
  const arrival = (await as(person).drop(name, text)).body as { id: string };
  const res = await as(person).post(`/inbox/${arrival.id}/file`, {
    room: 'working',
    docType: 'note',
    ...tags,
  });
  if (res.status !== 201) throw new Error(`Not filed: ${JSON.stringify(res.body)}`);
  return (res.body as { id: string }).id;
}

const papers: Record<string, string> = {};
beforeAll(async () => {
  admin = adminOfTestDb();
  db = appOfTestDb();
  await resetDatabase(admin);
  papers.dpr = await file('dpr.docx', 'the DPR', {
    matterId: MATTER.hostelDpr.id,
    title: 'Hostel Block DPR',
    docType: 'dpr',
  });
  papers.sanction = await file('sanction.pdf', '%PDF sanction', {
    matterId: MATTER.banking.id,
    title: 'Bank reply on sanction terms',
    room: 'records',
    docType: 'letter',
  });
  papers.research = await file('survey.txt', 'a survey of hostels', {
    matterId: MATTER.hostelDpr.id,
    title: 'Hostel survey',
    room: 'library',
    docType: 'research',
  });
});
afterAll(async () => {
  await Promise.all([admin.destroy(), db.destroy()]);
});

describe('the papers of a Matter', () => {
  const inDpr = `/matters/${MATTER.hostelDpr.id}/documents`;

  it('are listed newest first for whoever may see the Business, and can be narrowed to a room', async () => {
    const res = await as(PERSON.suresh).get(inDpr);

    expect(res.status).toBe(200);
    expect(column(res, 'title')).toEqual(['Hostel survey', 'Hostel Block DPR']);
    expect(res.body).toMatchObject({ total: 2, page: 1 });
    expect(column(await as(PERSON.suresh).get(`${inDpr}?room=library`), 'title')).toEqual([
      'Hostel survey',
    ]);
    expect(column(await as(PERSON.drIyer).get(`${inDpr}?room=working`), 'title')).toEqual([
      'Hostel Block DPR',
    ]);
    expect((await as(PERSON.suresh).get(`${inDpr}?room=inbox`)).status).toBe(400);
  });

  it('the admin does not read the papers; a person named for another Business does not see these', async () => {
    expect((await as(PERSON.msFarah).get(inDpr)).status).toBe(403);
    expect((await as(PERSON.msFarah).get(`/documents/${papers.dpr}`)).status).toBe(403);
    expect((await as(PERSON.kiran).get(inDpr)).status).toBe(403);
    expect((await as(PERSON.kiran).fetch(`/documents/${papers.dpr}/content`)).status).toBe(403);
    expect((await as(PERSON.ravi).get(`/documents/${papers.dpr}`)).status).toBe(404);
    expect((await as(PERSON.meena).get(inDpr)).status).toBe(404);
  });

  it('a paper opens with its Business, its Matter and its versions; its file is handed over to be saved', async () => {
    const card = await as(PERSON.suresh).get(`/documents/${papers.sanction}`);
    const content = await as(PERSON.suresh).fetch(`/documents/${papers.sanction}/content`);

    expect(card.body).toMatchObject({
      title: 'Bank reply on sanction terms',
      room: 'records',
      status: 'record',
      docTypeLabel: 'Letter',
      business: { code: 'SRU' },
      matter: { title: 'Banking' },
      versions: [{ n: 1 }],
    });
    expect((content.body as Buffer).toString()).toBe('%PDF sanction');
    expect(content.headers['content-type']).toBe('application/pdf');
    expect(content.headers['content-disposition']).toBe(
      'attachment; filename="Bank reply on sanction terms.pdf"; filename*=UTF-8\'\'Bank%20reply%20on%20sanction%20terms.pdf',
    );
    expect(content.headers['cache-control']).toBe('private, no-store');
  });

  it('a version is asked for by its number; one that is not there is "no such version"', async () => {
    expect(
      (
        (await as(PERSON.suresh).fetch(`/documents/${papers.dpr}/content?version=1`)).body as Buffer
      ).toString(),
    ).toBe('the DPR');
    expect(
      (await as(PERSON.suresh).fetch(`/documents/${papers.dpr}/content?version=9`)).status,
    ).toBe(404);
    expect(
      (await as(PERSON.suresh).fetch(`/documents/${papers.dpr}/content?version=0`)).status,
    ).toBe(400);
    expect((await as(PERSON.suresh).get('/documents/not-an-id')).status).toBe(404);
  });
});

describe('re-filing a paper: the records owner', () => {
  it('to another Matter of the same room: the file is renamed where it is, and keeps its id in the vault', async () => {
    const id = await file('minutes.docx', 'minutes of the meeting', {
      matterId: MATTER.uniGeneral.id,
      title: 'Board minutes',
    });
    const before = await inVault('working', 'SRU/General', 'Board minutes.docx');

    const res = await as(PERSON.anand).post(`/documents/${id}/refile`, {
      matterId: MATTER.banking.id,
    });

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      matterId: MATTER.banking.id,
      room: 'working',
      status: 'draft',
    });
    const after = await inVault('working', 'SRU/Banking', 'Board minutes.docx');
    expect(after?.itemId).toBe(before?.itemId);
    expect(await inVault('working', 'SRU/General', 'Board minutes.docx')).toBeUndefined();
    const history = await as(PERSON.anand).get(`/history?recordId=${id}`);
    expect((history.body as { rows: { act: string; change: object }[] }).rows[0]).toMatchObject({
      act: 'office.document.refile',
      change: {
        before: { matterId: MATTER.uniGeneral.id, room: 'working' },
        after: { matterId: MATTER.banking.id, room: 'working' },
      },
    });
  });

  it('to another Business and another room: copied with its history, checked, and only then removed', async () => {
    const id = await file('trust note.txt', 'a note for the trust', {
      matterId: MATTER.uniGeneral.id,
      title: 'Trust note',
    });

    const res = await as(PERSON.anand).post(`/documents/${id}/refile`, {
      matterId: MATTER.trustGeneral.id,
      room: 'records',
    });

    expect(res.body).toMatchObject({
      businessId: BUSINESS.trust.id,
      matterId: MATTER.trustGeneral.id,
      room: 'records',
      status: 'record',
    });
    expect(await inVault('records', 'SET/General', 'Trust note.txt')).toBeDefined();
    expect(await inVault('working', 'SRU/General', 'Trust note.txt')).toBeUndefined();
    expect(
      ((await as(PERSON.suresh).fetch(`/documents/${id}/content`)).body as Buffer).toString(),
    ).toBe('a note for the trust');
  });

  it('where it already is changes nothing; a title taken there, or a Matter that is not open, is refused', async () => {
    const id = await file('second dpr.docx', 'another DPR', {
      matterId: MATTER.uniGeneral.id,
      title: 'Hostel Block DPR',
    });

    expect(
      (await as(PERSON.anand).post(`/documents/${id}/refile`, { matterId: MATTER.uniGeneral.id }))
        .status,
    ).toBe(200);
    expect((await as(PERSON.anand).get(`/history?recordId=${id}`)).body).toMatchObject({
      total: 1,
    });
    expect(
      no(await as(PERSON.anand).post(`/documents/${id}/refile`, { matterId: MATTER.hostelDpr.id })),
    ).toEqual([
      409,
      'ALREADY_EXISTS',
      'A paper named "Hostel Block DPR" is already in this Matter. Open it, or give this one a different title.',
    ]);
    expect(await inVault('working', 'SRU/General', 'Hostel Block DPR.docx')).toBeDefined();
  });

  it('the admin cannot re-file; nor can anyone move a paper into a Business they are not named for', async () => {
    expect(
      (
        await as(PERSON.msFarah).post(`/documents/${papers.dpr}/refile`, {
          matterId: MATTER.banking.id,
        })
      ).status,
    ).toBe(403);
    expect(
      no(
        await as(PERSON.ravi).post(`/documents/${papers.dpr}/refile`, {
          matterId: MATTER.northGeneral.id,
        }),
      )[0],
    ).toBe(404);
    // Anand is named for the limited Business, so he may move a paper into it; it then leaves everyone else's sight.
    const id = await file('land.txt', 'land record', {
      matterId: MATTER.uniGeneral.id,
      title: 'Land record',
    });
    expect(
      (
        await as(PERSON.anand).post(`/documents/${id}/refile`, {
          matterId: MATTER.familyGeneral.id,
        })
      ).status,
    ).toBe(200);
    expect(no(await as(PERSON.suresh).get(`/documents/${id}`))[0]).toBe(404);
    expect((await as(PERSON.kiran).get(`/documents/${id}`)).status).toBe(200);
  });

  it('into the Confidential room only by someone named for it', async () => {
    const id = await file('pay.txt', 'pay scales', {
      matterId: MATTER.coGeneral.id,
      title: 'Pay scales',
    });

    expect(
      no(
        await as(PERSON.anand).post(`/documents/${id}/refile`, {
          matterId: MATTER.coGeneral.id,
          room: 'confidential',
        }),
      ),
    ).toEqual([
      403,
      'NOT_NAMED',
      'You are not named for the Confidential room, so you cannot file a paper there.',
    ]);
  });
});

describe('the papers of a Matter follow it', () => {
  it('a renamed Matter takes its papers to its new folder in the vault', async () => {
    const matter = (
      (
        await as(PERSON.babu).post(`/businesses/${BUSINESS.trust.id}/matters`, {
          title: 'Scholarships',
        })
      ).body as { id: string }
    ).id;
    await file('rules.txt', 'scholarship rules', { matterId: matter, title: 'Scholarship rules' });

    await as(PERSON.anand).patch(`/matters/${matter}`, { title: 'Scholarships 2026' });

    expect(
      await inVault('working', 'SET/Scholarships 2026', 'Scholarship rules.txt'),
    ).toBeDefined();
    expect(await inVault('working', 'SET/Scholarships', 'Scholarship rules.txt')).toBeUndefined();
  });

  it('merged twins: the papers of the one that goes are in the other, in the lists and in the vault', async () => {
    const twin = (
      (
        await as(PERSON.babu).post(`/businesses/${BUSINESS.trust.id}/matters`, {
          title: 'Scholarship scheme',
        })
      ).body as { id: string }
    ).id;
    const target = (
      (await as(PERSON.babu).get(`/businesses/${BUSINESS.trust.id}/matters`)).body as {
        rows: { id: string; title: string }[];
      }
    ).rows.find((row) => row.title === 'Scholarships 2026')?.id as string;
    const paper = await file('list.txt', 'list of scholars', {
      matterId: twin,
      title: 'List of scholars',
    });

    const res = await as(PERSON.anand).post(`/matters/${twin}/merge`, { intoId: target });

    expect(res.status).toBe(200);
    expect(
      column(await as(PERSON.babu).get(`/matters/${target}/documents`), 'title').sort(),
    ).toEqual(['List of scholars', 'Scholarship rules']);
    expect((await as(PERSON.babu).get(`/documents/${paper}`)).body).toMatchObject({
      matterId: target,
    });
    expect(await inVault('working', 'SET/Scholarships 2026', 'List of scholars.txt')).toBeDefined();
    const history = await as(PERSON.anand).get(`/history?recordId=${twin}`);
    expect(
      (history.body as { rows: { change: { papersMoved: number } }[] }).rows[0]?.change.papersMoved,
    ).toBe(1);
  });

  it('two Matters that each hold a paper of the same title are not merged until one is renamed', async () => {
    const a = (
      (await as(PERSON.babu).post(`/businesses/${BUSINESS.trust.id}/matters`, { title: 'Twin A' }))
        .body as { id: string }
    ).id;
    const b = (
      (await as(PERSON.babu).post(`/businesses/${BUSINESS.trust.id}/matters`, { title: 'Twin B' }))
        .body as { id: string }
    ).id;
    await file('n1.txt', 'note one', { matterId: a, title: 'Note' });
    await file('n2.txt', 'note two', { matterId: b, title: 'Note' });

    expect(no(await as(PERSON.anand).post(`/matters/${a}/merge`, { intoId: b }))).toEqual([
      409,
      'ALREADY_EXISTS',
      'Both Matters hold a paper named "Note". Rename one of them, then merge.',
    ]);
    // Refused whole: the Matter is still open, and its paper is where it was.
    expect((await as(PERSON.babu).get(`/matters/${a}`)).body).toMatchObject({ state: 'open' });
    expect(await inVault('working', 'SET/Twin A', 'Note.txt')).toBeDefined();
  });
});
