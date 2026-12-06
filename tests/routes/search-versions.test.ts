import type { Knex } from 'knex';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { MATTER } from '../../src/db/seeds/businesses';
import { CAMPUS, PERSON } from '../../src/db/seeds/people-and-structure';
import { inScope } from '../../src/db/scope';
import { resetDatabase } from '../../src/db/setup';
import { readVersionTexts, summariseVersions } from '../../src/services/beat-jobs';
import { makeDocx } from '../../src/text/extract';
import { adminOfTestDb, appOfTestDb } from '../db/support';
import { headOfficeVault, office } from '../support/office';
import { clockAt } from '../support/passes';

/** Batch 17: the Chairman's search finds every version, its summary, the exact words and every mail. */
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

interface Found {
  title: string;
  versions: { n: number; by: string | null; snippet: string | null }[];
  summary: string | null;
}
const search = async (q: string, extra = '') =>
  (await as(PERSON.drIyer).get(`/search?q=${encodeURIComponent(q)}${extra}`)).body as {
    total: number;
    rows: Found[];
    mail: { total: number; page: number; rows: unknown[] };
  };

beforeAll(async () => {
  admin = adminOfTestDb();
  db = appOfTestDb();
  await resetDatabase(admin);
  const arrival = (
    await as(PERSON.babu).drop(
      'Generator.docx',
      makeDocx(['Diesel generator for the library', 'Quoted by Vasavi Electricals at 18 lakh.']),
    )
  ).body as { id: string };
  const id = (
    (
      await as(PERSON.babu).post(`/inbox/${arrival.id}/file`, {
        matterId: MATTER.uniGeneral.id,
        room: 'working',
        docType: 'letter',
        title: 'Library generator',
      })
    ).body as { id: string }
  ).id;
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
  clock.set(new Date(clock.now().getTime() + 60_000));
  await headOfficeVault().save(
    itemId,
    makeDocx(['Diesel generator for the library', 'Quoted by Sri Lakshmi Power at 16 lakh.']),
    clock.now(),
  );
  await as(PERSON.babu).post('/sync/tick');
  await inScope(db, scope, (tx) =>
    readVersionTexts(tx, headOfficeVault(), CAMPUS.aMain.id, clock.now()),
  );
});

afterAll(async () => {
  await Promise.all([admin.destroy(), db.destroy()]);
});

describe('GET /search for the Chairman', () => {
  it('finds a word that is only in an older version, and names that version', async () => {
    const found = await search('Vasavi');
    expect(found.total).toBe(1);
    expect(found.rows[0]?.title).toBe('Library generator');
    expect(found.rows[0]?.versions.map((v) => v.n)).toEqual([1]);
    expect(found.rows[0]?.versions[0]?.snippet).toContain('⟦Vasavi⟧');
  });

  it('finds the exact words only when asked for exactly', async () => {
    expect((await search('Lakshmi Power', '&exact=true')).total).toBe(1);
    expect((await search('Power Lakshmi', '&exact=true')).total).toBe(0);
  });

  it('pages the mails and says which page', async () => {
    const found = await search('generator', '&mailPage=2');
    expect(found.mail).toMatchObject({ page: 2 });
  });

  it('with the AI on, summarises each version once, and never a Confidential paper', async () => {
    const secret = (
      await as(PERSON.babu).drop('Merger.txt', Buffer.from('Made-up merger at 50 crore'))
    ).body as { id: string };
    await as(PERSON.babu).post(`/inbox/${secret.id}/file`, {
      matterId: MATTER.uniGeneral.id,
      room: 'confidential',
      docType: 'note',
      title: 'Merger',
    });
    await inScope(db, scope, (tx) =>
      readVersionTexts(tx, headOfficeVault(), CAMPUS.aMain.id, clock.now()),
    );
    const asked: string[] = [];
    vi.stubEnv('AI_PROVIDER', 'claude');
    vi.stubEnv('AI_API_KEY', 'made-up-key');
    vi.stubGlobal('fetch', (_url: string, init: { body: string }) => {
      asked.push(init.body);
      return Promise.resolve(
        new Response(JSON.stringify({ content: [{ type: 'text', text: 'A made-up summary.' }] }), {
          status: 200,
        }),
      );
    });
    try {
      const done = await inScope(db, scope, (tx) =>
        summariseVersions(tx, CAMPUS.aMain.id, clock.now()),
      );
      expect(done).toBe(2);
      expect(asked.some((body) => body.includes('Merger'))).toBe(false);
      expect(
        await inScope(db, scope, (tx) => summariseVersions(tx, CAMPUS.aMain.id, clock.now())),
      ).toBe(0);
    } finally {
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
    }
    await inScope(db, scope, (tx) =>
      tx.withSchema('office').table('version_texts').update({ summary: null, summary_by: null }),
    );
  });

  it('writes no summary while the AI is off, and never invents one', async () => {
    expect(
      await inScope(db, scope, (tx) => summariseVersions(tx, CAMPUS.aMain.id, clock.now())),
    ).toBe(0);
    expect((await search('generator')).rows[0]?.summary ?? null).toBeNull();
  });
});
