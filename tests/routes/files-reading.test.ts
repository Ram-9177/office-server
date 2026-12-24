import type { Knex } from 'knex';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MATTER } from '../../src/db/seeds/businesses';
import { CAMPUS, PERSON } from '../../src/db/seeds/people-and-structure';
import { inScope } from '../../src/db/scope';
import { resetDatabase } from '../../src/db/setup';
import { readVersionTexts } from '../../src/services/beat-jobs';
import { readStaleTexts } from '../../src/services/texts';
import type { Vault, Vaults } from '../../src/vault';
import { adminOfTestDb, appOfTestDb } from '../db/support';
import { headOfficeVault, no, office, testVaultsForTick } from '../support/office';
import { clockAt } from '../support/passes';

/**
 * Batch 37 (Sri, 23 Dec 2026: 300 GB to bring in from OneDrive): the heartbeat reads new files for a
 * time each minute, an admin's setting, instead of three heavy files; a version takes the words its
 * paper already read from the same file; and the admin sees how far the reading is, and how full the
 * OneDrive is.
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
const inHeadOffice = <T>(work: (tx: Knex.Transaction) => Promise<T>) => inScope(db, scope, work);

/** Files a made-up text file as a working paper, and gives its id. */
async function fileOne(name: string, words: string): Promise<string> {
  const arrival = (await as(PERSON.babu).drop(name, Buffer.from(words))).body as { id: string };
  const filed = await as(PERSON.babu).post(`/inbox/${arrival.id}/file`, {
    matterId: MATTER.uniGeneral.id,
    room: 'working',
    docType: 'letter',
    title: name.replace(/\.[^.]+$/, ''),
  });
  return (filed.body as { id: string }).id;
}

beforeAll(async () => {
  admin = adminOfTestDb();
  db = appOfTestDb();
  await resetDatabase(admin);
});
afterAll(async () => {
  await Promise.all([admin.destroy(), db.destroy()]);
});

describe('reading new files by time (Batch 37)', () => {
  it('reads nothing once its time is up, and every waiting paper while it has time', async () => {
    const id = await fileOne(
      'Hostel water tank.txt',
      'The overhead tank at the girls hostel leaks.',
    );
    // As if it had just come in: its words not read yet (the app login may not remove words; the owner may).
    await inScope(admin, scope, (tx) =>
      tx.withSchema('office').table('document_texts').where('document_id', id).delete(),
    );
    const vault = headOfficeVault();
    expect(
      await inHeadOffice((tx) =>
        readStaleTexts(tx, vault, CAMPUS.aMain.id, clock.now(), 500, performance.now() - 1),
      ),
    ).toBe(0);
    expect(
      await inHeadOffice((tx) =>
        readStaleTexts(tx, vault, CAMPUS.aMain.id, clock.now(), 500, performance.now() + 30_000),
      ),
    ).toBeGreaterThanOrEqual(1);
  });

  it('a version takes the words its paper already read from the same file, without opening it again', async () => {
    const id = await fileOne('Scholarship list.txt', 'Merit scholarship list for the first year.');
    const opened: string[] = [];
    const real = headOfficeVault();
    // A vault that says which files it was asked to open.
    const watching: Vault = {
      ...real,
      read: (itemId, versionId) => {
        opened.push(itemId);
        return real.read(itemId, versionId);
      },
    };
    await inHeadOffice((tx) => readVersionTexts(tx, watching, CAMPUS.aMain.id, clock.now(), 500));
    const kept = await inHeadOffice((tx) =>
      tx
        .withSchema('office')
        .table('version_texts')
        .where('document_id', id)
        .first<{ state: string; body: string }>('state', 'body'),
    );
    expect(kept).toMatchObject({
      state: 'read',
      body: expect.stringContaining('Merit scholarship') as unknown,
    });
    const itemId = await inHeadOffice(
      async (tx) =>
        (
          await tx
            .withSchema('office')
            .table('documents')
            .where('id', id)
            .first<{ vault_item_id: string }>('vault_item_id')
        ).vault_item_id,
    );
    expect(opened).not.toContain(itemId);
  });

  it('the admin sets how many seconds of each minute go to reading, between 5 and 50', async () => {
    const set = await as(PERSON.msFarah).get('/settings');
    expect(JSON.stringify(set.body)).toContain('files.read_seconds');
  });
});

describe('GET /files/reading', () => {
  it('tells the admin how many files are read, waiting, without words or too big, and how full the vault is', async () => {
    const res = await as(PERSON.msFarah).get('/files/reading');
    expect(res.status).toBe(200);
    const body = res.body as {
      papers: { total: number; read: number; noWords: number; tooBig: number; waiting: number };
      readLastHour: number;
      minutesLeft: number | null;
      space: unknown;
    };
    const { total, read, noWords, tooBig, waiting } = body.papers;
    expect(total).toBeGreaterThan(0);
    expect(read + noWords + tooBig + waiting).toBe(total);
    expect(read).toBeGreaterThan(0);
    // The practice vault is a folder: it has no limit, and says nothing about space.
    expect(body.space).toBeNull();
  });

  it("is the admin's only: office staff and the Chairman are refused", async () => {
    expect(no(await as(PERSON.babu).get('/files/reading'))[0]).toBe(403);
    expect(no(await as(PERSON.drIyer).get('/files/reading'))[0]).toBe(403);
  });

  it('counts only its own office: another organisation sees none of these papers', async () => {
    const res = await as(PERSON.ravi).get('/files/reading');
    if (res.status === 200) {
      expect((res.body as { papers: { total: number } }).papers.total).toBeLessThan(
        ((await as(PERSON.msFarah).get('/files/reading')).body as { papers: { total: number } })
          .papers.total,
      );
    } else {
      expect(res.status).toBe(403);
    }
  });
});

describe("Microsoft's own search, for files not read yet (Batch 37)", () => {
  it('finds a paper whose words are not read yet when Microsoft finds it, and says its words wait', async () => {
    const id = await fileOne('Zebra crossing.txt', 'A painted crossing in front of the main gate.');
    await inScope(admin, scope, (tx) =>
      tx.withSchema('office').table('document_texts').where('document_id', id).delete(),
    );
    const itemId = await inHeadOffice(
      async (tx) =>
        (
          await tx
            .withSchema('office')
            .table('documents')
            .where('id', id)
            .first<{ vault_item_id: string }>('vault_item_id')
        ).vault_item_id,
    );
    const asked: string[] = [];
    // A vault whose own search finds that file for the word "gate", as Microsoft would by its words.
    const withSearch: Vaults = {
      of: (site) => ({
        ...testVaultsForTick().of(site),
        search: (words: string) => {
          asked.push(words);
          return Promise.resolve(words === 'gate' ? [itemId] : []);
        },
      }),
    };
    const app = office(db, { clock, vault: withSearch });
    const found = (await app.as(PERSON.babu, clock.now()).get('/search?q=gate')).body as {
      rows: { title: string; wordsRead: boolean }[];
    };
    expect(found.rows).toContainEqual(
      expect.objectContaining({ title: 'Zebra crossing', wordsRead: false }),
    );
    expect(asked).toEqual(['gate']);
  });

  it('asks Microsoft nothing once every paper is read', async () => {
    await inHeadOffice((tx) =>
      readStaleTexts(
        tx,
        headOfficeVault(),
        CAMPUS.aMain.id,
        clock.now(),
        500,
        performance.now() + 30_000,
      ),
    );
    const asked: string[] = [];
    const withSearch: Vaults = {
      of: (site) => ({
        ...testVaultsForTick().of(site),
        search: (words: string) => {
          asked.push(words);
          return Promise.resolve([]);
        },
      }),
    };
    const res = await office(db, { clock, vault: withSearch })
      .as(PERSON.babu, clock.now())
      .get('/search?q=gate');
    expect(res.status).toBe(200);
    expect(asked).toEqual([]);
  });
});
