import type { Knex } from 'knex';
import { LOGIN, SCHEMA } from '../knex';

/**
 * A person's mobile number (Sri, 8 December 2026: "admin create — mail and name, mobile"). Kept on the
 * office's own list of people; only digits, spaces, dashes and one leading +, 10 to 15 digits.
 */
export async function up(knex: Knex): Promise<void> {
  await knex.raw(`
    alter table office.shadow_users add column mobile text;
    alter table office.shadow_users add constraint shadow_users_mobile_is_a_number
      check (mobile is null or (mobile ~ '^[+]{0,1}[0-9][0-9 -]{8,20}$'
        and length(regexp_replace(mobile, '[^0-9]', '', 'g')) between 10 and 15));
  `);
  await knex.raw('grant update (mobile) on ??.shadow_users to ??', [SCHEMA, LOGIN.app]);
}

export async function down(knex: Knex): Promise<void> {
  await knex.raw('alter table office.shadow_users drop column mobile');
}
