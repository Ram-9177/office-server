import type { Knex } from 'knex';
import { SCHEMA } from './knex';
import { migrationSource } from './migrations';
import { SEEDS } from './seeds';

/**
 * What the `db:` commands and the tests do to a database. Every function takes a connection of the
 * admin login, the one that owns the tables. The API never calls any of this.
 */

/** Knex keeps its own two tables in `office` too, so nothing lands in `public`. */
export const MIGRATIONS_TABLE = { schemaName: SCHEMA, tableName: 'knex_migrations' };

/** Makes the `office` schema if it is not there. The admin login makes it, and so owns it. */
export async function ensureSchema(admin: Knex): Promise<void> {
  await admin.raw('create schema if not exists ??', [SCHEMA]);
}

/** Runs every migration that has not run yet. Gives the names of the ones it ran, in order. */
export async function migrateToLatest(admin: Knex): Promise<string[]> {
  await ensureSchema(admin);
  const [, ran] = (await admin.migrate.latest({ migrationSource, ...MIGRATIONS_TABLE })) as [
    number,
    string[],
  ];
  return ran;
}

/** Throws away every table and every row of Office, and leaves an empty `office` schema. */
export async function emptyDatabase(admin: Knex): Promise<void> {
  await admin.raw('drop schema if exists ?? cascade', [SCHEMA]);
  await admin.raw('create schema ??', [SCHEMA]);
}

/** Loads the made-up data. All of it or none of it: one transaction. */
export async function seedDatabase(admin: Knex): Promise<void> {
  await admin.transaction(async (trx) => {
    for (const seed of SEEDS) {
      await seed.run(trx);
    }
  });
}

/** Empty, migrate from zero, seed: the same state every time. */
export async function resetDatabase(admin: Knex): Promise<void> {
  await emptyDatabase(admin);
  await migrateToLatest(admin);
  await seedDatabase(admin);
}
