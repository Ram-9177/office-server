import type { Knex } from 'knex';
import { LOGIN, SCHEMA } from '../knex';

/**
 * The app login may look inside the `office` schema.
 *
 * That is all it gets here. It may not create anything in the schema, and it has no right on any table:
 * each later migration grants, table by table, exactly what the API needs on that table.
 */
export async function up(knex: Knex): Promise<void> {
  await knex.raw('grant usage on schema ?? to ??', [SCHEMA, LOGIN.app]);
}

export async function down(knex: Knex): Promise<void> {
  await knex.raw('revoke usage on schema ?? from ??', [SCHEMA, LOGIN.app]);
}
