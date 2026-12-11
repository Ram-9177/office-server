import type { Knex } from 'knex';
import { LOGIN, SCHEMA } from '../knex';

/**
 * Sri, 11 December 2026: the authenticator app is removed from the office's sign-in. A login is its
 * name and password only. The keys phones held are dropped, so no secret is left behind in the table.
 * Past sign-in records that say `code_needed` or `wrong_code` stay as they were: history is never
 * rewritten.
 */
export async function up(knex: Knex): Promise<void> {
  await knex.raw(
    `
    alter table ??.logins
      drop column totp_secret,
      drop column totp_pending,
      drop column totp_last_step;
  `,
    [SCHEMA],
  );
}

/** Brings the columns back, empty: a key that was dropped cannot come back, so nobody has one. */
export async function down(knex: Knex): Promise<void> {
  await knex.raw(
    `alter table ??.logins
       add column totp_secret text,
       add column totp_pending text,
       add column totp_last_step bigint`,
    [SCHEMA],
  );
  await knex.raw(`grant update (totp_secret, totp_pending, totp_last_step) on ??.logins to ??`, [
    SCHEMA,
    LOGIN.app,
  ]);
}
