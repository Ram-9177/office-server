import type { Knex } from 'knex';
import { LOGIN, SCHEMA } from '../knex';

/**
 * The admin adds and keeps people in the app, while the office runs on its own (Sri, 5 December 2026).
 *
 * The copy of people gets an email and a moment someone left the office. A person is never deleted:
 * the history outlasts them. The app login may now add a person and change these columns, and nothing
 * else of the copy. When the office joins UOS, the platform fills this table and the admin's
 * `office.person.manage` comes out of the catalogue.
 */
export async function up(knex: Knex): Promise<void> {
  await knex.schema.withSchema(SCHEMA).alterTable('shadow_users', (table) => {
    table.text('email');
    table.timestamp('left_at', { useTz: true });
    table.check(`email is null or email ~ '^[^@\\s]+@[^@\\s]+$'`, [], 'shadow_users_email_shape');
  });
  await knex.raw(
    'create unique index shadow_users_one_email on ??.shadow_users (campus_id, lower(email)) where email is not null',
    [SCHEMA],
  );
  await knex.raw('grant insert on ??.shadow_users to ??', [SCHEMA, LOGIN.app]);
  await knex.raw(
    'grant update (display_name, email, department_id, left_at, updated_at) on ??.shadow_users to ??',
    [SCHEMA, LOGIN.app],
  );
}

export async function down(knex: Knex): Promise<void> {
  await knex.raw('revoke insert, update on ??.shadow_users from ??', [SCHEMA, LOGIN.app]);
  await knex.raw('drop index ??.shadow_users_one_email', [SCHEMA]);
  await knex.schema.withSchema(SCHEMA).alterTable('shadow_users', (table) => {
    table.dropChecks(['shadow_users_email_shape']);
    table.dropColumn('left_at');
    table.dropColumn('email');
  });
}
