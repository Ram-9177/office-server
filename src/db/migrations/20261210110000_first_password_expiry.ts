import type { Knex } from 'knex';

/**
 * Security, 10 December 2026: a first password (given by the admin or mailed) that is never used runs
 * out after `signin.first_password_days`. The sign-in record names it, so the admin can see why.
 */
const OLD = `'signed_in', 'password_changed', 'unknown', 'wrong_password', 'code_needed', 'wrong_code',
      'locked', 'off', 'must_change', 'reset_sent', 'reset_not_sent', 'password_reset'`;

export async function up(knex: Knex): Promise<void> {
  await knex.raw(`
    alter table office.sign_ins drop constraint sign_ins_reason;
    alter table office.sign_ins add constraint sign_ins_reason check (reason in (${OLD}, 'first_expired'));
  `);
}

export async function down(knex: Knex): Promise<void> {
  await knex.raw(`
    alter table office.sign_ins drop constraint sign_ins_reason;
    alter table office.sign_ins add constraint sign_ins_reason check (reason in (${OLD}));
  `);
}
