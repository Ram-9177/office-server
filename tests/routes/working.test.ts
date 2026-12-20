import type { Knex } from 'knex';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BUSINESS, MATTER } from '../../src/db/seeds/businesses';
import { PERSON } from '../../src/db/seeds/people-and-structure';
import { resetDatabase } from '../../src/db/setup';
import { fingerprintOf } from '../../src/vault';
import { adminOfTestDb, appOfTestDb } from '../db/support';
import { column, headOfficeVault, no, office, REASON } from '../support/office';
import { clockAt, NOW } from '../support/passes';

let admin: Knex;
let db: Knex;
type Person = Parameters<ReturnType<typeof office>['as']>[0];
const clock = clockAt();
const as = (person: Person) => office(db, { clock }).as(person, clock.now());
const vault = headOfficeVault;

interface Card {
  id: string;
  title: string;
  status: string;
  currentRevision: string | null;
  changedSinceStamp: boolean;
  versions: { n: number; savedBy: { name: string } | null; note: string | null }[];
  revisions: {
    id: string;
    label: string;
    current: boolean;
    superseded: boolean;
    withdrawn: { reason: string } | null;
    changeNote: string;
    onWhoseWord: string | null;
    stampedBy: { name: string };
    fromVersion: number;
    fileName: string;
  }[];
}
const card = async (id: string, person: Person = PERSON.suresh) =>
  (await as(person).get(`/documents/${id}`)).body as Card;

/** Drops a file and files it. Gives the id of the paper. */
async function file(
  name: string,
  text: string,
  tags: { matterId?: string; title: string; room?: string },
  person: Person = PERSON.babu,
): Promise<string> {
  const arrival = (await as(person).drop(name, text)).body as { id: string };
  const res = await as(person).post(`/inbox/${arrival.id}/file`, {
    matterId: MATTER.hostelDpr.id,
    room: 'working',
    docType: 'dpr',
    ...tags,
  });
  if (res.status !== 201) throw new Error(`Not filed: ${JSON.stringify(res.body)}`);
  return (res.body as { id: string }).id;
}
const save = (
  id: string,
  text: string,
  person: Person = PERSON.babu,
  name = 'Hostel Block DPR.docx',
) => as(person).upload(`/documents/${id}/versions?name=${encodeURIComponent(name)}`, text);
const press = (
  id: string,
  size: 'revision' | 'correction',
  changeNote: string,
  more: object = {},
  person: Person = PERSON.babu,
) => as(person).post(`/documents/${id}/stamp`, { size, changeNote, ...more });

let dpr: string;
beforeAll(async () => {
  admin = adminOfTestDb();
  db = appOfTestDb();
  await resetDatabase(admin);
  dpr = await file('SRU hostel DPR.docx', 'draft one', { title: 'Hostel Block DPR' });
});
afterAll(async () => {
  await Promise.all([admin.destroy(), db.destroy()]);
});

describe('working is pencil: one living file, and every save a new version of it', () => {
  it('a new version is saved over the same file, with the name of whoever saved it', async () => {
    const res = await as(PERSON.suresh).upload(
      `/documents/${dpr}/versions?name=Hostel%20Block%20DPR.docx&note=Costs%20revised`,
      'draft two',
    );

    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      status: 'draft',
      size: 9,
      version: { n: 2, savedBy: { id: PERSON.suresh.id }, note: 'Costs revised' },
    });
    const seen = await card(dpr);
    expect(seen.versions.map((each) => [each.n, each.savedBy?.name, each.note])).toEqual([
      [2, 'Suresh', 'Costs revised'],
      [1, 'Babu', 'As it arrived'],
    ]);
    expect(
      ((await as(PERSON.babu).fetch(`/documents/${dpr}/content`)).body as Buffer).toString(),
    ).toBe('draft two');
    expect(
      (
        (await as(PERSON.babu).fetch(`/documents/${dpr}/content?version=1`)).body as Buffer
      ).toString(),
    ).toBe('draft one');
    // One file in the vault, with both versions: nothing was saved beside it.
    const inVault = await vault().find({
      room: 'working',
      folder: 'SRU/Hostel Block DPR',
      name: 'Hostel Block DPR.docx',
    });
    expect(await vault().versions(inVault?.itemId ?? '')).toHaveLength(2);
  });

  it('the same file again saves nothing; another kind of file, or an empty one, is refused', async () => {
    expect(no(await save(dpr, 'draft two'))).toEqual([
      409,
      'NOTHING_CHANGED',
      'This is the same file as the last version. Nothing was saved.',
    ]);
    expect(no(await save(dpr, '%PDF', PERSON.babu, 'dpr as pdf.pdf'))).toEqual([
      400,
      'OTHER_KIND_OF_FILE',
      'This paper is a .docx file. Save your work as that, or file the other file as a new paper.',
    ]);
    expect((await save(dpr, '')).status).toBe(400);
    expect(
      (await as(PERSON.babu).post(`/documents/${dpr}/versions?name=a.docx`, { text: 'x' })).status,
    ).toBe(400);
  });

  it('a paper that was filed as it came is ink: it takes no new version', async () => {
    const record = await file('sanction.pdf', '%PDF sanction', {
      title: 'Sanction letter',
      room: 'records',
    });

    expect(no(await save(record, '%PDF changed', PERSON.babu, 'sanction.pdf'))).toEqual([
      409,
      'NOT_A_WORKING_PAPER',
      'This paper is kept as it came, and is not changed. Only a working paper takes a new version.',
    ]);
    expect(no(await press(record, 'revision', 'As received'))[1]).toBe('NOT_A_WORKING_PAPER');
  });

  it('the admin saves nothing; nor does someone named for another Business', async () => {
    for (const person of [PERSON.msFarah, PERSON.kiran]) {
      expect((await save(dpr, 'not theirs', person)).status, person.name).toBe(403);
      expect((await press(dpr, 'revision', 'Not theirs', {}, person)).status, person.name).toBe(
        403,
      );
    }
    expect((await save(dpr, 'other org', PERSON.ravi)).status).toBe(404);
  });

  it('what Word saved on the shared account is the next version at the next look, with nobody named', async () => {
    const inVault = await vault().find({
      room: 'working',
      folder: 'SRU/Hostel Block DPR',
      name: 'Hostel Block DPR.docx',
    });
    await as(PERSON.babu).post('/inbox/look');
    await vault().save(inVault?.itemId ?? '', Buffer.from('draft three, typed in Word'), NOW);
    await vault().put(
      { room: 'working', folder: 'SRU', name: 'saved by hand.docx' },
      Buffer.from('stray'),
      NOW,
    );

    const seen = (await as(PERSON.babu).post('/inbox/look')).body as {
      versions: number;
      strays: number;
    };

    expect(seen).toMatchObject({ versions: 1, strays: 1, missing: 0 });
    expect((await card(dpr)).versions[0]).toMatchObject({ n: 3, savedBy: null });
    expect((await as(PERSON.babu).post('/inbox/look')).body).toMatchObject({
      versions: 0,
      strays: 0,
    });
  });
});

describe('Final is a stamp', () => {
  it('there is nothing to correct before the first final, and every stamp says why', async () => {
    expect(no(await press(dpr, 'correction', 'A typo'))).toEqual([
      409,
      'NO_FINAL_YET',
      'There is no final yet to correct. Mark it Final as a new revision.',
    ]);
    expect(no(await press(dpr, 'revision', ' '))).toEqual([
      400,
      'INVALID_INPUT',
      'Say in one line what changed. Every stamp says why.',
    ]);
    expect(
      no(
        await as(PERSON.babu).post(`/documents/${dpr}/stamp`, {
          size: 'final',
          changeNote: 'x y z',
        }),
      )[2],
    ).toBe('Say whether this is a new revision or a small correction.');
  });

  it('the first stamp is Rev 1: a frozen copy in Records, and the working file goes on', async () => {
    const res = await press(dpr, 'revision', 'First final, for the board');

    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      status: 'final',
      currentRevision: '1',
      revision: {
        label: '1',
        changeNote: 'First final, for the board',
        onWhoseWord: null,
        stampedBy: { id: PERSON.babu.id },
        stampedAt: NOW.toISOString(),
        fileName: 'SRU_Hostel-Block-DPR_Rev01_2026-11-11.docx',
        current: true,
        superseded: false,
        withdrawn: null,
      },
    });
    const frozen = await vault().find({
      room: 'records',
      folder: 'SRU/Hostel Block DPR',
      name: 'SRU_Hostel-Block-DPR_Rev01_2026-11-11.docx',
    });
    expect(frozen?.fingerprint).toBe(fingerprintOf(Buffer.from('draft three, typed in Word')));
    expect(await vault().versions(frozen?.itemId ?? '')).toHaveLength(1);
    expect(
      await vault().find({
        room: 'working',
        folder: 'SRU/Hostel Block DPR',
        name: 'Hostel Block DPR.docx',
      }),
    ).toBeDefined();

    const seen = await card(dpr);
    expect(seen).toMatchObject({ status: 'final', currentRevision: '1', changedSinceStamp: false });
    expect(seen.revisions).toMatchObject([
      { label: '1', current: true, stampedBy: { name: 'Babu' }, fromVersion: 3 },
    ]);
    const history = await as(PERSON.anand).get(`/history?recordId=${dpr}`);
    expect((history.body as { rows: { act: string; change: object }[] }).rows[0]).toMatchObject({
      act: 'office.document.stamp',
      change: {
        before: { currentRevision: null, status: 'draft' },
        after: { currentRevision: '1', status: 'final' },
        changeNote: 'First final, for the board',
      },
    });
  });

  it('pressed again with nothing changed, it is refused: the same content is never stamped twice', async () => {
    expect(no(await press(dpr, 'revision', 'Again'))).toEqual([
      409,
      'NOTHING_CHANGED',
      'Nothing has changed since Rev 1. There is nothing new to mark Final.',
    ]);
    expect(no(await press(dpr, 'correction', 'Again'))[1]).toBe('NOTHING_CHANGED');
  });

  it('a small correction is Rev 1.1, and takes in what Word saved since the app last looked', async () => {
    const inVault = await vault().find({
      room: 'working',
      folder: 'SRU/Hostel Block DPR',
      name: 'Hostel Block DPR.docx',
    });
    await vault().save(inVault?.itemId ?? '', Buffer.from('draft three, typo fixed'), NOW);

    const res = await press(dpr, 'correction', 'Spelling of the contractor', {}, PERSON.suresh);

    expect(res.body).toMatchObject({
      currentRevision: '1.1',
      revision: { label: '1.1', fileName: 'SRU_Hostel-Block-DPR_Rev01.1_2026-11-11.docx' },
    });
    const seen = await card(dpr);
    expect(seen.versions[0]).toMatchObject({ n: 4, savedBy: null });
    expect(
      seen.revisions.map((each) => [each.label, each.current, each.superseded, each.fromVersion]),
    ).toEqual([
      ['1.1', true, false, 4],
      ['1', false, true, 3],
    ]);
  });

  it('a change in content is Rev 2, on whose word it was made; the card says when the pencil has moved on', async () => {
    await save(dpr, 'the DPR with two more floors');
    expect((await card(dpr)).changedSinceStamp).toBe(true);
    // Two in the morning in India is still the evening before by the world's clock.
    clock.set(new Date('2026-12-03T02:00:00+05:30'));

    const res = await press(dpr, 'revision', 'Two floors added', {
      onWhoseWord: ' Chairman  sir ',
    });

    expect(res.body).toMatchObject({
      currentRevision: '2',
      // The day a stamp carries is the day in India, whatever the server's own clock says.
      revision: {
        label: '2',
        onWhoseWord: 'Chairman sir',
        fileName: 'SRU_Hostel-Block-DPR_Rev02_2026-12-03.docx',
      },
    });
    expect((await card(dpr)).changedSinceStamp).toBe(false);
    clock.set(NOW);
  });

  it("the plan's DPR goes final five times: corrections count inside a revision, revisions count on", async () => {
    const stamps: [string, 'revision' | 'correction'][] = [
      ['v6', 'correction'],
      ['v7', 'correction'],
      ['v8', 'revision'],
      ['v9', 'revision'],
      ['v10', 'correction'],
      ['v11', 'revision'],
    ];
    const labels: string[] = [];
    for (const [text, size] of stamps) {
      await save(dpr, `the DPR, ${text}`);
      labels.push(
        ((await press(dpr, size, `Change in ${text}`)).body as { currentRevision: string })
          .currentRevision,
      );
    }

    expect(labels).toEqual(['2.1', '2.2', '3', '4', '4.1', '5']);
    const seen = await card(dpr);
    expect(seen.currentRevision).toBe('5');
    expect(seen.revisions.filter((each) => each.current).map((each) => each.label)).toEqual(['5']);
    expect(seen.revisions).toHaveLength(9);
    // Every one of them is still in Records, frozen: nine copies beside the one working file.
    for (const each of seen.revisions) {
      expect(
        await vault().find({
          room: 'records',
          folder: 'SRU/Hostel Block DPR',
          name: each.fileName,
        }),
        each.label,
      ).toBeDefined();
    }
  });

  it('nothing is stamped under a closed Matter: its papers are read-only', async () => {
    const matter = (
      (
        await as(PERSON.babu).post(`/businesses/${BUSINESS.uni.id}/matters`, {
          title: 'Old tender',
        })
      ).body as { id: string }
    ).id;
    const paper = await file('tender.docx', 'the tender', {
      matterId: matter,
      title: 'Tender notice',
    });
    await as(PERSON.anand).post(`/matters/${matter}/close`, { reason: 'Awarded' });
    const readOnly = [
      409,
      'READ_ONLY',
      '"Old tender" is closed, so its papers are read-only. Ask the records owner to reopen it.',
    ];

    expect(no(await press(paper, 'revision', 'Too late'))).toEqual(readOnly);
    expect(no(await save(paper, 'changed', PERSON.babu, 'tender.docx'))).toEqual(readOnly);
    expect(no(await as(PERSON.babu).patch(`/documents/${paper}`, { party: 'Someone' }))).toEqual(
      readOnly,
    );
    expect((await as(PERSON.babu).get(`/documents/${paper}`)).status).toBe(200);
  });
});

describe('a clean copy for outside, and the copy kept inside', () => {
  it('inside the office a stamped copy keeps its stamped name', async () => {
    const [current] = (await card(dpr)).revisions;
    const res = await as(PERSON.suresh).fetch(`/revisions/${current?.id}/content`);

    expect((res.body as Buffer).toString()).toBe('the DPR, v11');
    expect(res.headers['content-disposition']).toContain(`filename="${current?.fileName}"`);
    expect((await as(PERSON.msFarah).fetch(`/revisions/${current?.id}/content`)).status).toBe(403);
  });

  it('a clean copy for outside asks why and for whom, like a print, and the history keeps it (UAT, 20 Dec)', async () => {
    const [current] = (await card(dpr)).revisions;
    const bare = await as(PERSON.suresh).post(`/revisions/${current?.id}/copy`);
    expect(no(bare).slice(0, 2)).toEqual([400, 'INVALID_INPUT']);
    const odd = await as(PERSON.suresh).post(`/revisions/${current?.id}/copy`, {
      reason: { pick: 'Because', note: 'To nobody in particular' },
    });
    expect(no(odd).slice(0, 2)).toEqual([400, 'NO_SUCH_REASON']);
    const given = await as(PERSON.suresh).post(`/revisions/${current?.id}/copy`, {
      reason: { pick: 'To the bank', note: 'SBI Tenali, for the loan file' },
    });
    expect(given.status).toBe(201);
    const history = (await as(PERSON.anand).get(`/history?recordId=${dpr}`)).body as {
      rows: { change: { reason?: { pick: string; note: string } } }[];
    };
    expect(history.rows[0]?.change.reason).toEqual({
      pick: 'To the bank',
      note: 'SBI Tenali, for the loan file',
    });
  });

  it('the copy that leaves carries the title and nothing of its revision, and is written down', async () => {
    const [current] = (await card(dpr)).revisions;
    const res = await as(PERSON.suresh)
      .post(`/revisions/${current?.id}/copy`, { reason: REASON })
      .buffer(true)
      .parse((raw, done) => {
        const parts: Buffer[] = [];
        raw.on('data', (part: Buffer) => parts.push(part));
        raw.on('end', () => done(null, Buffer.concat(parts)));
      });

    expect(res.status).toBe(201);
    expect((res.body as Buffer).toString()).toBe('the DPR, v11');
    expect(res.headers['content-disposition']).toBe(
      'attachment; filename="Hostel Block DPR.docx"; filename*=UTF-8\'\'Hostel%20Block%20DPR.docx',
    );
    expect(res.headers['content-disposition']).not.toMatch(/rev|v\d/i);
    const history = await as(PERSON.anand).get(`/history?recordId=${dpr}`);
    expect((history.body as { rows: { act: string; change: object }[] }).rows[0]).toMatchObject({
      act: 'office.copy.make',
      change: { revisionId: current?.id, fileName: 'Hostel Block DPR.docx' },
    });
  });

  it('only the current final is sent: an older one names the one to send, and the Chairman sends none', async () => {
    const seen = await card(dpr);
    const older = seen.revisions[1];

    expect(
      no(await as(PERSON.suresh).post(`/revisions/${older?.id}/copy`, { reason: REASON })),
    ).toEqual([409, 'NOT_CURRENT', 'This is not the current final. Send Rev 5 instead.']);
    // The admin does not read papers, so she sends none.
    expect(
      (
        await as(PERSON.msFarah).post(`/revisions/${seen.revisions[0]?.id}/copy`, {
          reason: REASON,
        })
      ).status,
    ).toBe(403);
  });
});

describe('withdrawing a stamped copy', () => {
  it('needs a reason; anyone but the admin may (Sri, 6 Dec)', async () => {
    const [current] = (await card(dpr)).revisions;

    expect(
      no(await as(PERSON.babu).post(`/revisions/${current?.id}/withdraw`, { reason: '' }))[2],
    ).toBe('Say in a few words why this stamped copy is being withdrawn.');
    expect(
      (
        await as(PERSON.msFarah).post(`/revisions/${current?.id}/withdraw`, {
          reason: 'Not mine to pull',
        })
      ).status,
    ).toBe(403);
  });

  it('the current final falls back to the one before; the withdrawn copy stays in Records, marked; its number is never used again', async () => {
    const before = await card(dpr);
    const rev5 = before.revisions[0];

    const res = await as(PERSON.babu).post(`/revisions/${rev5?.id}/withdraw`, {
      reason: 'Wrong annexure attached',
    });

    expect(res.body).toMatchObject({ status: 'final', currentRevision: '4.1' });
    const after = await card(dpr);
    expect(after.revisions[0]).toMatchObject({
      label: '5',
      current: false,
      superseded: false,
      withdrawn: { reason: 'Wrong annexure attached' },
    });
    expect(after.revisions[1]).toMatchObject({ label: '4.1', current: true });
    expect(
      await vault().find({
        room: 'records',
        folder: 'SRU/Hostel Block DPR',
        name: rev5?.fileName ?? '',
      }),
    ).toBeDefined();
    expect(
      no(await as(PERSON.babu).post(`/revisions/${rev5?.id}/copy`, { reason: REASON })),
    ).toEqual([409, 'WITHDRAWN', 'This stamped copy was withdrawn. It is not sent outside.']);
    // Pressed twice: withdrawn once, and the first reason stands.
    expect(
      (await as(PERSON.babu).post(`/revisions/${rev5?.id}/withdraw`, { reason: 'Again' })).status,
    ).toBe(200);
    expect((await card(dpr)).revisions[0]?.withdrawn).toMatchObject({
      reason: 'Wrong annexure attached',
    });

    // The working file still holds what was withdrawn, so it can be stamped again: as Rev 6, never 5.
    const again = await press(dpr, 'revision', 'With the right annexure');
    expect(again.body).toMatchObject({ currentRevision: '6' });
  });

  it('a withdrawn correction keeps its number too: the next correction takes the one after', async () => {
    const paper = await file('circular.docx', 'circular', {
      matterId: MATTER.uniGeneral.id,
      title: 'Circular',
    });
    await press(paper, 'revision', 'First final');
    await save(paper, 'circular, date corrected', PERSON.babu, 'Circular.docx');
    await press(paper, 'correction', 'Date corrected');
    const wrong = (await card(paper)).revisions[0];
    await as(PERSON.babu).post(`/revisions/${wrong?.id}/withdraw`, {
      reason: 'The date was right before',
    });
    await save(paper, 'circular, venue corrected', PERSON.babu, 'Circular.docx');

    const res = await press(paper, 'correction', 'Venue corrected');

    expect(res.body).toMatchObject({ currentRevision: '1.2' });
    expect((await card(paper)).revisions.map((each) => each.label)).toEqual(['1.2', '1.1', '1']);
  });

  it('the records owner withdraws any; with every stamp withdrawn the paper is a draft again', async () => {
    const paper = await file('note.docx', 'a note', {
      matterId: MATTER.uniGeneral.id,
      title: 'Board note',
    });
    await press(paper, 'revision', 'First final');
    const [only] = (await card(paper)).revisions;

    const res = await as(PERSON.anand).post(`/revisions/${only?.id}/withdraw`, {
      reason: 'Sent to the wrong board',
    });

    expect(res.body).toMatchObject({ status: 'draft', currentRevision: null });
    expect(no(await press(paper, 'correction', 'A typo'))[1]).toBe('NO_FINAL_YET');
    expect((await press(paper, 'revision', 'Final again')).body).toMatchObject({
      currentRevision: '2',
    });
  });
});

describe('the tags of a paper', () => {
  it('a new title renames the file in the vault; a title with its state in it is refused', async () => {
    const paper = await file('agenda.docx', 'agenda', {
      matterId: MATTER.uniGeneral.id,
      title: 'Agenda',
    });

    const res = await as(PERSON.suresh).patch(`/documents/${paper}`, {
      title: 'Agenda for the governing body',
      party: 'Governing body',
      docDate: '2026-12-01',
    });

    expect(res.body).toMatchObject({
      title: 'Agenda for the governing body',
      party: 'Governing body',
      docDate: '2026-12-01',
    });
    expect(
      await vault().find({
        room: 'working',
        folder: 'SRU/General',
        name: 'Agenda for the governing body.docx',
      }),
    ).toBeDefined();
    expect(
      no(await as(PERSON.suresh).patch(`/documents/${paper}`, { title: 'Agenda final' }))[1],
    ).toBe('TITLE_HAS_STATE');
    expect(
      no(await as(PERSON.suresh).patch(`/documents/${paper}`, { title: 'Board note' }))[1],
    ).toBe('ALREADY_EXISTS');
    const history = await as(PERSON.anand).get(`/history?recordId=${paper}`);
    expect((history.body as { rows: { change: object }[] }).rows[0]?.change).toEqual({
      before: { title: 'Agenda', party: null, docDate: null },
      after: {
        title: 'Agenda for the governing body',
        party: 'Governing body',
        docDate: '2026-12-01',
      },
    });
  });

  it('a tag sent empty is cleared; one not sent is left alone; nothing sent, or nothing new, changes nothing', async () => {
    const paper = await file('memo.docx', 'memo', {
      matterId: MATTER.uniGeneral.id,
      title: 'Memo',
    });
    await as(PERSON.babu).patch(`/documents/${paper}`, { party: 'Registrar', refNo: 'SRU/7' });

    const cleared = await as(PERSON.babu).patch(`/documents/${paper}`, { party: null });

    expect(cleared.body).toMatchObject({ party: null, refNo: 'SRU/7' });
    expect((await as(PERSON.babu).patch(`/documents/${paper}`, {})).status).toBe(400);
    expect((await as(PERSON.babu).patch(`/documents/${paper}`, { refNo: 'SRU/7' })).status).toBe(
      200,
    );
    expect((await as(PERSON.anand).get(`/history?recordId=${paper}`)).body).toMatchObject({
      total: 3,
    });
    expect((await as(PERSON.msFarah).patch(`/documents/${paper}`, { party: 'Me' })).status).toBe(
      403,
    );
  });
});

describe('deleting a draft', () => {
  it('your own draft goes, with a reason: out of the lists, out of the vault, and its title is free again', async () => {
    const paper = await file('scrap.docx', 'scrap', {
      matterId: MATTER.uniGeneral.id,
      title: 'Scrap paper',
    });

    expect(
      (await as(PERSON.msFarah).post(`/documents/${paper}/remove`, { reason: 'Not needed' }))
        .status,
    ).toBe(403);
    expect((await as(PERSON.babu).post(`/documents/${paper}/remove`, { reason: '' })).status).toBe(
      400,
    );
    const res = await as(PERSON.babu).post(`/documents/${paper}/remove`, {
      reason: 'Started by mistake',
    });

    expect(res.body).toEqual({ id: paper, removed: true });
    expect((await as(PERSON.babu).get(`/documents/${paper}`)).status).toBe(404);
    expect(
      column(await as(PERSON.babu).get(`/matters/${MATTER.uniGeneral.id}/documents`), 'title'),
    ).not.toContain('Scrap paper');
    expect(
      await vault().find({ room: 'working', folder: 'SRU/General', name: 'Scrap paper.docx' }),
    ).toBeUndefined();
    // The same file and the same title can come in again.
    expect(
      await file('scrap.docx', 'scrap', { matterId: MATTER.uniGeneral.id, title: 'Scrap paper' }),
    ).not.toBe(paper);
  });

  it("the records owner deletes anybody's draft", async () => {
    const paper = await file('other.docx', 'other', {
      matterId: MATTER.uniGeneral.id,
      title: 'Other draft',
    });

    expect(
      (
        await as(PERSON.anand).post(`/documents/${paper}/remove`, {
          reason: 'A duplicate of the agenda',
        })
      ).status,
    ).toBe(200);
  });

  it('a paper that was ever marked Final is kept, and so is one that was filed as it came', async () => {
    expect(
      no(await as(PERSON.anand).post(`/documents/${dpr}/remove`, { reason: 'Clean up' })),
    ).toEqual([
      409,
      'HAS_STAMPS',
      'This paper has been marked Final, so it is kept. A stamped copy can be withdrawn, with a reason.',
    ]);
    const record = await file('order.pdf', '%PDF order', {
      matterId: MATTER.uniGeneral.id,
      title: 'Court order',
      room: 'records',
    });
    expect(
      no(await as(PERSON.anand).post(`/documents/${record}/remove`, { reason: 'Clean up' }))[1],
    ).toBe('NOT_A_DRAFT');
  });
});

describe('stamped copies follow their paper', () => {
  it('to the new folder when the Matter is renamed, and to another Matter of the same Business; never to another room', async () => {
    const matter = (
      (await as(PERSON.babu).post(`/businesses/${BUSINESS.trust.id}/matters`, { title: 'Land' }))
        .body as { id: string }
    ).id;
    const paper = await file('deed.docx', 'the deed', { matterId: matter, title: 'Sale deed' });
    await press(paper, 'revision', 'As executed');
    const name = (await card(paper)).revisions[0]?.fileName ?? '';

    await as(PERSON.anand).patch(`/matters/${matter}`, { title: 'Land at Kondapur' });
    expect(
      await vault().find({ room: 'records', folder: 'SET/Land at Kondapur', name }),
    ).toBeDefined();

    expect(
      no(
        await as(PERSON.anand).post(`/documents/${paper}/refile`, {
          matterId: matter,
          room: 'records',
        }),
      )[1],
    ).toBe('HAS_STAMPS');
    expect(
      no(
        await as(PERSON.anand).post(`/documents/${paper}/refile`, {
          matterId: MATTER.uniGeneral.id,
        }),
      )[1],
    ).toBe('HAS_STAMPS');
    const moved = await as(PERSON.anand).post(`/documents/${paper}/refile`, {
      matterId: MATTER.trustGeneral.id,
    });
    expect(moved.status).toBe(200);
    expect(await vault().find({ room: 'records', folder: 'SET/General', name })).toBeDefined();
    expect(
      await vault().find({ room: 'working', folder: 'SET/General', name: 'Sale deed.docx' }),
    ).toBeDefined();
  });
});
