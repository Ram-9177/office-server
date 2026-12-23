import type { Knex } from 'knex';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CAMPUS, PERSON } from '../../src/db/seeds/people-and-structure';
import { inScope } from '../../src/db/scope';
import { resetDatabase } from '../../src/db/setup';
import { STAGING_NAMES, useStagingNames } from '../../scripts/admin/staging-names';
import { adminOfTestDb } from '../db/support';

// 21 Dec (Sri): on staging the office's people go by the names of the people who will use it, so the
// test handbook reads clearly. The tests keep the made-up names; only staging changes.

let admin: Knex;
const scope = {
  orgId: CAMPUS.aMain.orgId,
  campusId: CAMPUS.aMain.id,
  campusScope: 'SINGLE' as const,
  allowedCampuses: [],
};

beforeAll(async () => {
  admin = adminOfTestDb();
  await resetDatabase(admin);
});
afterAll(async () => {
  await resetDatabase(admin);
  await admin.destroy();
});

describe('the names on staging', () => {
  it('are the office’s own: Sriram the admin, KVK Rao the Chairman, Vinay, John and Terry', () => {
    expect(STAGING_NAMES).toEqual({
      msFarah: { name: 'Sriram', login: 'sriram' },
      drIyer: { name: 'KVK Rao', login: 'kvkrao' },
      babu: { name: 'Vinay', login: 'vinay' },
      suresh: { name: 'John', login: 'john' },
      kiran: { name: 'Terry', login: 'terry' },
    });
  });

  it('rename the people in place, so their roles and papers stay theirs', async () => {
    await inScope(admin, scope, (trx) => useStagingNames(trx));
    const names = await inScope<string[]>(admin, scope, (trx) =>
      trx
        .withSchema('office')
        .table('shadow_users')
        .whereIn('id', [PERSON.msFarah.id, PERSON.drIyer.id, PERSON.babu.id, PERSON.anand.id])
        .orderBy('display_name')
        .pluck('display_name'),
    );
    expect(names).toEqual(['Anand', 'KVK Rao', 'Sriram', 'Vinay']);
  });
});
