import type { Knex } from 'knex';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MATTER } from '../../src/db/seeds/businesses';
import { CAMPUS, PERSON } from '../../src/db/seeds/people-and-structure';
import { inScope } from '../../src/db/scope';
import { resetDatabase } from '../../src/db/setup';
import { acceptWordChanges } from '../../src/text/clean';
import { readWordTrackedChanges } from '../../src/text/diff';
import { makeDocx } from '../../src/text/extract';
import { beat } from '../../src/tick';
import { adminOfTestDb, appOfTestDb } from '../db/support';
import { headOfficeVault, no, office, testVaultsForTick } from '../support/office';
import { clockAt } from '../support/passes';

/** Batch 17: the paper read inside the app, every part tagged, and a paragraph changed from there. */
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

interface Para {
  index: number | null;
  text: string;
  status: string;
  runs: { text: string; change: string }[];
  by: { name: string | null; roleLabel: string | null; how: string | null; version: number };
}
const preview = async (id: string, person: Person = PERSON.babu) =>
  (await as(person).get(`/documents/${id}/preview`)).body as { kind: string; paragraphs: Para[] };

let letter: string;
let itemId: string;

beforeAll(async () => {
  admin = adminOfTestDb();
  db = appOfTestDb();
  await resetDatabase(admin);
  const arrival = (
    await as(PERSON.babu).drop(
      'Lease.docx',
      makeDocx([
        'To the Registrar',
        'The rent is 2,20,000 a month.',
        'The Trust may end the lease at three months notice.',
      ]),
    )
  ).body as { id: string };
  letter = (
    (
      await as(PERSON.babu).post(`/inbox/${arrival.id}/file`, {
        matterId: MATTER.uniGeneral.id,
        room: 'working',
        docType: 'letter',
        title: 'Hostel lease renewal',
      })
    ).body as { id: string }
  ).id;
  itemId = await inScope(
    db,
    scope,
    async (tx) =>
      (
        await tx
          .withSchema('office')
          .table('documents')
          .where('id', letter)
          .first<{ vault_item_id: string }>('vault_item_id')
      ).vault_item_id,
  );
  // Anand opens it in Word and changes the rent and takes out the last line.
  later(10);
  expect((await as(PERSON.anand).post(`/documents/${letter}/open-edit`)).status).toBe(201);
  later(5);
  await headOfficeVault().save(
    itemId,
    makeDocx(['To the Registrar', 'The rent is 2,40,000 a month.']),
    clock.now(),
    { name: 'Anand', email: null },
  );
  await beat({
    db,
    vaults: testVaultsForTick(),
    clock,
    office: () => Promise.resolve({ orgId: CAMPUS.aMain.orgId, campusId: CAMPUS.aMain.id }),
  });
});

afterAll(async () => {
  await Promise.all([admin.destroy(), db.destroy()]);
});

describe('GET /documents/:id/preview', () => {
  it('tags each paragraph with who brought it in, as which role, and shows the words that changed', async () => {
    const seen = await preview(letter);
    expect(seen.kind).toBe('tagged');
    const [first, rent, removed] = seen.paragraphs;
    expect(first).toMatchObject({
      text: 'To the Registrar',
      status: 'same',
      by: { name: 'Babu', how: 'inbox', version: 1 },
    });
    expect(rent).toMatchObject({
      status: 'changed',
      by: { name: 'Anand', roleLabel: 'Records owner', how: 'word', version: 2 },
    });
    expect(rent?.runs.filter((r) => r.change !== 'same')).toEqual([
      { text: '2,20,000', change: 'removed' },
      { text: '2,40,000', change: 'added' },
    ]);
    expect(removed).toMatchObject({ status: 'removed', index: null, by: { name: 'Anand' } });
  });

  it('is refused, as "no such paper", outside the Business', async () => {
    expect(no(await as(PERSON.ravi).get(`/documents/${letter}/preview`))[0]).toBe(404);
  });
});

describe('POST /documents/:id/paragraphs', () => {
  it("changes one paragraph as a tracked change in the person's name and role, as a new version", async () => {
    later(30);
    const res = await as(PERSON.suresh).post(`/documents/${letter}/paragraphs`, {
      op: 'replace',
      index: 1,
      expected: 'The rent is 2,40,000 a month.',
      text: 'The rent is 2,40,000 a month, rising 5 % each year.',
      viaAi: true,
    });
    expect(res.status).toBe(201);
    expect(res.body).toEqual({ version: 3 });
    const bytes = await headOfficeVault().read(itemId);
    const tracked = readWordTrackedChanges(bytes);
    expect(tracked.authors.map((a) => a.author)).toEqual(['Suresh (Office staff, with the AI)']);
    const seen = await preview(letter);
    expect(seen.paragraphs[1]).toMatchObject({
      text: 'The rent is 2,40,000 a month, rising 5 % each year.',
      by: { name: 'Suresh', how: 'ai', version: 3 },
    });
    const history = (await as(PERSON.babu).get(`/documents/${letter}/history`)).body as {
      rows: { what: string }[];
    };
    expect(history.rows[0]?.what).toBe('Changed a paragraph with the AI');
  });

  it('adds and removes a paragraph', async () => {
    later(1);
    expect(
      (
        await as(PERSON.babu).post(`/documents/${letter}/paragraphs`, {
          op: 'add',
          index: 1,
          expected: 'The rent is 2,40,000 a month, rising 5 % each year.',
          text: 'Repairs above 50,000 are shared.',
        })
      ).status,
    ).toBe(201);
    later(1);
    expect(
      (
        await as(PERSON.babu).post(`/documents/${letter}/paragraphs`, {
          op: 'remove',
          index: 0,
          expected: 'To the Registrar',
        })
      ).status,
    ).toBe(201);
    const text = acceptWordChanges((await headOfficeVault().read(itemId)).toString('latin1'));
    expect(text.length).toBeGreaterThan(0);
    const seen = await preview(letter);
    expect(seen.paragraphs.filter((p) => p.status !== 'removed').map((p) => p.text)).toEqual([
      'The rent is 2,40,000 a month, rising 5 % each year.',
      'Repairs above 50,000 are shared.',
    ]);
  });

  it('refuses to change a paper kept in Records: a kept paper never changes', async () => {
    const arrival = (await as(PERSON.babu).drop('Received.docx', makeDocx(['A letter received.'])))
      .body as { id: string };
    const kept = (
      (
        await as(PERSON.babu).post(`/inbox/${arrival.id}/file`, {
          matterId: MATTER.uniGeneral.id,
          room: 'records',
          docType: 'letter',
          title: 'Letter received',
        })
      ).body as { id: string }
    ).id;
    const res = await as(PERSON.babu).post(`/documents/${kept}/paragraphs`, {
      op: 'remove',
      index: 0,
      expected: 'A letter received.',
    });
    expect(no(res).slice(0, 2)).toEqual([409, 'NOT_A_WORKING_PAPER']);
  });

  it('refuses a paragraph someone changed meanwhile, and a role that may not change papers', async () => {
    const stale = await as(PERSON.babu).post(`/documents/${letter}/paragraphs`, {
      op: 'replace',
      index: 0,
      expected: 'The rent is 2,20,000 a month.',
      text: 'x',
    });
    expect(no(stale).slice(0, 2)).toEqual([409, 'PARAGRAPH_MOVED']);
    expect(
      no(
        await as(PERSON.msFarah).post(`/documents/${letter}/paragraphs`, {
          op: 'remove',
          index: 0,
          expected: 'x',
        }),
      )[0],
    ).toBe(403);
  });
});

describe('POST /documents/:id/ai-rewrite', () => {
  it('says plainly when the AI is not switched on', async () => {
    const res = await as(PERSON.babu).post(`/documents/${letter}/ai-rewrite`, {
      passage: 'Repairs above 50,000 are shared.',
      ask: 'Make it formal',
    });
    expect(no(res).slice(0, 2)).toEqual([409, 'AI_OFF']);
  });
});

describe('the words that changed inside one paragraph', () => {
  it('read as what was taken out, then what came in, never as a braid of words', async () => {
    const { wordDiff } = await import('../../src/services/preview');
    expect(
      wordDiff(
        'The University asks to renew from April.',
        'Rent is proposed at 2,40,000 from April.',
      ),
    ).toEqual([
      { text: 'The University asks to renew', change: 'removed' },
      { text: ' ', change: 'same' },
      { text: 'Rent is proposed at 2,40,000', change: 'added' },
      { text: ' from April.', change: 'same' },
    ]);
    expect(
      wordDiff('Rent is 2,20,000 a month.', 'Rent is 2,40,000 a month.').filter(
        (r) => r.change !== 'same',
      ),
    ).toEqual([
      { text: '2,20,000', change: 'removed' },
      { text: '2,40,000', change: 'added' },
    ]);
  });

  it('after a Final, what the Final already holds reads plain: only later changes are marked, the tags stay', async () => {
    const open = (
      (await as(PERSON.anand).get(`/documents/${letter}/preview`)).body as {
        openChanges: number;
      }
    ).openChanges;
    if (open > 0) {
      later(1);
      expect(
        (await as(PERSON.anand).post(`/documents/${letter}/accept-changes`, { seen: open })).status,
      ).toBe(201);
    }
    later(1);
    const stamped = await as(PERSON.anand).post(`/documents/${letter}/stamp`, {
      size: 'revision',
      changeNote: 'Rent revised',
    });
    expect(stamped.status).toBe(201);
    const seen = await preview(letter);
    expect(seen.paragraphs.filter((p) => p.status !== 'same')).toEqual([]);
    expect(seen.paragraphs.some((p) => p.by.version > 1 && p.by.name !== null)).toBe(true);
  });
});
