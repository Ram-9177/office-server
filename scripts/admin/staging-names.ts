import type { Knex } from 'knex';
import { PERSON } from '../../src/db/seeds/people-and-structure';

/**
 * On staging only (21 Dec 2026, Sri): the office's people go by the names of those who will use it, so
 * the test handbook reads clearly: "Sriram the admin", not "Ms Farah". The tests and the practice
 * database keep the made-up names. The people are renamed in place, so their roles and the year of
 * papers they wrote stay theirs. Their logins take the same names.
 */
export const STAGING_NAMES: Partial<Record<keyof typeof PERSON, { name: string; login: string }>> =
  {
    msFarah: { name: 'Sriram', login: 'sriram' },
    drIyer: { name: 'KVK Rao', login: 'kvkrao' },
    babu: { name: 'Vinay', login: 'vinay' },
    suresh: { name: 'John', login: 'john' },
    kiran: { name: 'Terry', login: 'terry' },
  };

/** The login a seeded person gets on staging: the office's own name where there is one. */
export const stagingLogin = (key: string): string =>
  STAGING_NAMES[key as keyof typeof PERSON]?.login ?? key.toLowerCase();

/** Renames the seeded people on staging. Run inside the seed's transaction, with its scope set. */
export async function useStagingNames(trx: Knex.Transaction): Promise<void> {
  for (const [key, staging] of Object.entries(STAGING_NAMES)) {
    await trx
      .withSchema('office')
      .table('shadow_users')
      .where('id', PERSON[key as keyof typeof PERSON].id)
      .update({ display_name: staging.name, updated_at: trx.fn.now() });
  }
}
