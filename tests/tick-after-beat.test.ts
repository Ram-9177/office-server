import type { Knex } from 'knex';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CAMPUS } from '../src/db/seeds/people-and-structure';
import { resetDatabase } from '../src/db/setup';
import { beat } from '../src/tick';
import type { Vault, Vaults } from '../src/vault';
import { adminOfTestDb, appOfTestDb } from './db/support';
import { clockAt } from './support/passes';

// 21 Dec 2026 review: when looking at Microsoft failed (not connected yet, or a hiccup), the rest of
// the beat (reading new texts, paragraphs, summaries, mail) was skipped too, every minute, until
// Microsoft answered again. The rest of the beat must still run, and the failure must still be told.

let admin: Knex;
let db: Knex;
const clock = clockAt();

/** A vault that cannot reach Microsoft: every call fails. */
const unreachable = new Proxy({} as Vault, {
  get: () => () => Promise.reject(new Error('Microsoft did not answer')),
});
const vaults: Vaults = { of: () => unreachable };
const office = () => Promise.resolve({ orgId: CAMPUS.aMain.orgId, campusId: CAMPUS.aMain.id });

beforeAll(async () => {
  admin = adminOfTestDb();
  db = appOfTestDb();
  await resetDatabase(admin);
});

afterAll(async () => {
  await db.destroy();
  await admin.destroy();
});

describe('the heartbeat when Microsoft cannot be reached', () => {
  it('still does the rest of the beat, and still says the look failed', async () => {
    let rest = 0;
    await expect(
      beat({ db, vaults, clock, office, afterBeat: () => Promise.resolve(void rest++) }),
    ).rejects.toThrow('Microsoft did not answer');
    expect(rest).toBe(1);
  });

  it('tells both failures when the rest fails too', async () => {
    const failed = beat({
      db,
      vaults,
      clock,
      office,
      afterBeat: () => Promise.reject(new Error('a summary failed')),
    });
    await expect(failed).rejects.toThrow(/Microsoft did not answer.*a summary failed/);
  });
});
