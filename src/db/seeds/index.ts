import type { Knex } from 'knex';
import { seedBusinesses } from './businesses';
import { seedPeopleAndStructure } from './people-and-structure';
import { seedRoles } from './roles';

export interface OfficeSeed {
  name: string;
  run(trx: Knex.Transaction): Promise<void>;
}

/**
 * The made-up data of the practice database and the tests, in the order it is loaded.
 * It is never loaded in production: `db:seed` and `db:reset` refuse to run there.
 */
export const SEEDS: readonly OfficeSeed[] = [
  { name: '001_people_and_structure', run: seedPeopleAndStructure },
  { name: '002_businesses', run: seedBusinesses },
  { name: '003_roles', run: seedRoles },
];
