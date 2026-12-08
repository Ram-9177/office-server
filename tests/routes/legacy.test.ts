import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { Knex } from 'knex';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BUSINESS, MATTER } from '../../src/db/seeds/businesses';
import { PERSON } from '../../src/db/seeds/people-and-structure';
import { resetDatabase } from '../../src/db/setup';
import { legacyTitle } from '../../src/services/legacy';
import { makeDocx } from '../../src/text/extract';
import { findTextTools, NO_TOOLS, useTextTools } from '../../src/text/tools';
import { adminOfTestDb, appOfTestDb } from '../db/support';
import { headOfficeVault, no, office } from '../support/office';
import { clockAt } from '../support/passes';

let admin: Knex;
let db: Knex;
type Person = Parameters<ReturnType<typeof office>['as']>[0];
const clock = clockAt();
const as = (person: Person) => office(db, { clock }).as(person, clock.now());
const real = (name: string) => readFileSync(path.join(__dirname, '..', 'text', 'real', name));
const old = (folder: string, name: string, bytes: Buffer | string) =>
  headOfficeVault().put(
    { room: 'legacy', folder, name },
    typeof bytes === 'string' ? Buffer.from(bytes) : bytes,
    clock.now(),
  );

interface Paper {
  id: string;
  title: string;
  room: string;
  status: string;
  businessCode: string;
}
interface Twin {
  fingerprint: string;
  papers: (Paper & { matterTitle: string; mayPutAside: boolean })[];
}
const listed = async (q = '', person: Person = PERSON.anand) =>
  (await as(person).get(`/legacy?q=${encodeURIComponent(q)}`)).body as {
    rows: Paper[];
    total: number;
  };
const look = (person: Person = PERSON.anand) =>
  as(person).post('/legacy/look', { businessId: BUSINESS.uni.id });
const found = async (q: string, person: Person = PERSON.babu) =>
  (
    (await as(person).get(`/search?q=${encodeURIComponent(q)}`)).body as {
      rows: { title: string }[];
    }
  ).rows.map((each) => each.title);

beforeAll(async () => {
  admin = adminOfTestDb();
  db = appOfTestDb();
  await resetDatabase(admin);
  useTextTools(await findTextTools());
});
afterAll(async () => {
  useTextTools(NO_TOOLS);
  await Promise.all([admin.destroy(), db.destroy()]);
});

describe('pass 1: old folders are copied into Legacy, and listed as they are', () => {
  it('each file becomes a read-only paper under its Business’s “Old files” Matter', async () => {
    await old('2019/Bank', 'Loan letter FINAL v2.docx', makeDocx(['Old loan letter to the bank.']));
    await old('SET/Trust deeds', 'Deed 1998.docx', makeDocx(['The trust deed of 1998.']));
    await old('2019/Bank', 'setup.exe', 'MZ program');

    const res = await look();

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ listed: 2, skipped: 1 });
    const { rows } = await listed();
    expect(rows.map((each) => [each.title, each.businessCode, each.room, each.status])).toEqual([
      // The name is kept as it was, even with "FINAL v2": an old file is never renamed.
      ['2019 › Bank › Loan letter FINAL v2', 'SRU', 'legacy', 'legacy'],
      // A first folder named by a Business's short code puts the file in that Business.
      ['Trust deeds › Deed 1998', 'SET', 'legacy', 'legacy'],
    ]);
    const matters = (await as(PERSON.anand).get(`/businesses/${BUSINESS.uni.id}/matters`)).body as {
      rows: { title: string }[];
    };
    expect(matters.rows.map((each) => each.title)).toContain('Old files');
  });

  it('a second look lists only what is new; the same name in the same folder gets a number', async () => {
    expect((await look()).body).toMatchObject({ listed: 0 });
    await old('2019', 'Bank › Loan letter FINAL v2.docx', makeDocx(['Another letter.']));
    expect((await look()).body).toMatchObject({ listed: 1 });
    expect((await listed('loan letter')).rows.map((each) => each.title)).toEqual([
      '2019 › Bank › Loan letter FINAL v2',
      '2019 › Bank › Loan letter FINAL v2 (2)',
    ]);
    expect(legacyTitle(' a / b ', 'c.d.pdf')).toBe('a › b › c.d');
  });

  it('their words are read for search: Word, a scan by OCR, and an old Word 97 file', async (ctx) => {
    const tools = await findTextTools();
    if (tools.tesseract === undefined || tools.soffice === undefined) ctx.skip();
    await old('Scans', 'Bank sanction.png', real('scan.png'));
    await old('Scans', 'Board 2019.doc', real('old-word-97.doc'));
    await look();
    // Heavy files are read a few at a time; a second look reads the rest.
    await look();

    expect(await found('trust deed')).toEqual(['Trust deeds › Deed 1998']);
    expect(await found('eighteen months')).toEqual(['Scans › Bank sanction']);
    expect(await found('pangolin committee')).toEqual(['Scans › Board 2019']);
    const card = (
      await as(PERSON.anand).get(`/documents/${(await listed('sanction')).rows[0]?.id ?? ''}`)
    ).body as { text: { state: string; says: string } };
    expect(card.text).toMatchObject({
      state: 'ocr',
      says: 'The words of this scan were read by OCR and are searched. OCR can misread a word.',
    });
  }, 120_000);

  it('everyone but the admin brings old files in and sees the list (Sri, 6 Dec)', async () => {
    expect((await look(PERSON.anil)).status).toBe(403);
    expect((await as(PERSON.anil).get('/legacy')).status).toBe(403);
    expect((await as(PERSON.babu).get('/legacy')).status).toBe(200);
    expect((await as(PERSON.msFarah).get('/legacy')).status).toBe(403);
  });
});

describe('heavy files are read a few at a time, so one look never takes long', () => {
  it('four scans: three are read at the first look, the fourth at the next', async (ctx) => {
    const tools = await findTextTools();
    if (tools.tesseract === undefined) ctx.skip();
    const scan = real('scan.png');
    // Four different files (one byte apart), so none is a twin of another.
    for (let i = 1; i <= 4; i += 1) {
      await old('Batch scans', `Scan ${i}.png`, Buffer.concat([scan, Buffer.from([i])]));
    }
    const first = (await look()).body as { listed: number; read: number };
    const second = (await look()).body as { read: number };

    expect(first.listed).toBe(4);
    expect(first.read).toBe(3);
    expect(second.read).toBe(1);
  }, 120_000);
});

describe('pass 2 and 3: filed properly, one by one or many at once', () => {
  it('an old file filed into a Matter leaves Legacy and becomes a record', async () => {
    const [deed] = (await listed('deed')).rows;
    const res = await as(PERSON.anand).post(`/documents/${deed?.id ?? ''}/refile`, {
      matterId: MATTER.trustGeneral.id,
    });

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ room: 'records', status: 'record' });
    expect((await listed('deed')).total).toBe(0);
    expect(await found('trust deed')).toEqual(['Trust deeds › Deed 1998']);
  });
});

describe('twins: exactly the same file twice', () => {
  let twins: Twin[];
  beforeAll(async () => {
    const same = makeDocx(['The same circular, kept twice.']);
    await old('2020', 'Circular.docx', same);
    await old('2020/copies', 'Circular copy.docx', same);
    await look();
    // The Inbox will not take a file that is already filed, even in Legacy: it says where it is.
    expect(no(await as(PERSON.babu).drop('Circular.docx', same))[1]).toBe('ALREADY_FILED');
    twins = ((await as(PERSON.anand).get('/twins')).body as { rows: Twin[] }).rows;
  });

  it('are listed together, with which of them may be put aside', () => {
    const group = twins.find((each) => each.papers.some((p) => p.title.includes('Circular')));
    expect(group?.papers.map((p) => [p.title, p.mayPutAside])).toEqual([
      ['2020 › Circular', true],
      ['2020 › copies › Circular copy', true],
    ]);
  });

  it('the records owner keeps one and puts the others aside, with the history', async () => {
    const group = twins.find((each) => each.papers.some((p) => p.title.includes('Circular')));
    const [keep, aside] = group?.papers ?? [];
    const res = await as(PERSON.anand).post('/twins/merge', {
      keepId: keep?.id,
      asideIds: [aside?.id],
    });

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ putAside: [aside?.id] });
    expect((await listed('circular')).rows.map((each) => each.title)).toEqual(['2020 › Circular']);
    const history = (await as(PERSON.anand).get(`/history?recordId=${aside?.id ?? ''}`)).body as {
      rows: { change: { putAsideAsTwinOf?: string } }[];
    };
    expect(history.rows[0]?.change.putAsideAsTwinOf).toBe(keep?.id);
  });

  it('a record or a stamped paper is never put aside, and only exact twins merge', async () => {
    // The paper is filed and stamped first; an old copy of it turns up in the old folders later.
    const same = makeDocx(['A paper that was stamped.']);
    const arrival = (await as(PERSON.babu).drop('Stamped twin.docx', same)).body as { id: string };
    const filed = await as(PERSON.babu).post(`/inbox/${arrival.id}/file`, {
      matterId: MATTER.banking.id,
      room: 'working',
      title: 'Stamped paper',
      docType: 'letter',
    });
    const paperId = (filed.body as { id: string }).id;
    await as(PERSON.babu).post(`/documents/${paperId}/stamp`, {
      size: 'revision',
      changeNote: 'First',
    });
    await old('2021', 'Stamped.docx', same);
    await look();
    const [oldOne] = (await listed('stamped')).rows;

    expect(
      no(
        await as(PERSON.anand).post('/twins/merge', { keepId: oldOne?.id, asideIds: [paperId] }),
      )[1],
    ).toBe('KEEPS_ITS_PLACE');
    const [circular] = (await listed('circular')).rows;
    expect(
      no(
        await as(PERSON.anand).post('/twins/merge', { keepId: paperId, asideIds: [circular?.id] }),
      )[1],
    ).toBe('NOT_A_TWIN');
    expect(
      no(await as(PERSON.anand).post('/twins/merge', { keepId: paperId, asideIds: [paperId] }))[1],
    ).toBe('KEEP_IS_ASIDE');
    // Keeping the stamped paper and putting the old copy aside is right.
    expect(
      (await as(PERSON.anand).post('/twins/merge', { keepId: paperId, asideIds: [oldOne?.id] }))
        .status,
    ).toBe(200);
  });

  it('a twin in the Confidential room is not shown to someone not named for it', async () => {
    const secret = makeDocx(['A confidential twin.']);
    const arrival = (await as(PERSON.babu).drop('Secret.docx', secret)).body as { id: string };
    await as(PERSON.babu).post(`/inbox/${arrival.id}/file`, {
      matterId: MATTER.banking.id,
      room: 'confidential',
      title: 'Secret terms',
      docType: 'letter',
    });
    await old('2022', 'Secret copy.docx', secret);
    await look();

    const forAnand = JSON.stringify((await as(PERSON.anand).get('/twins')).body);
    expect(forAnand).not.toContain('Secret terms');
    expect(forAnand).not.toContain('Secret copy');
    expect((await as(PERSON.anil).get('/twins')).status).toBe(403);
  });
});
