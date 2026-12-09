import type { Knex } from 'knex';
import { LOGIN, SCHEMA } from '../knex';

/**
 * "Forgot your password?" (Sri, 8 December 2026): a link mailed to the person's own address lets them
 * choose a new password, once, for a short while (`signin.reset_minutes`). Only the link's fingerprint
 * (SHA-256) is kept, never the link: someone who reads this table cannot use what is in it.
 */
export async function up(knex: Knex): Promise<void> {
  await knex.raw(`
    create table office.password_resets (
      id uuid primary key default gen_random_uuid(),
      org_id uuid not null,
      campus_id uuid not null,
      login_id uuid not null,
      token_hash text not null,
      expires_at timestamptz not null,
      used_at timestamptz,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      constraint password_resets_id_org_id_unique unique (id, org_id),
      constraint password_resets_campus_of_the_organisation
        foreign key (campus_id, org_id) references office.shadow_campuses (id, org_id),
      constraint password_resets_hash_once unique (campus_id, token_hash),
      constraint password_resets_hash_is_sha256 check (token_hash ~ '^[0-9a-f]{64}$')
    );
    create index password_resets_by_login on office.password_resets (login_id, created_at desc);
    alter table office.sign_ins drop constraint sign_ins_reason;
    alter table office.sign_ins add constraint sign_ins_reason check (reason in (
      'signed_in', 'password_changed', 'unknown', 'wrong_password', 'code_needed', 'wrong_code',
      'locked', 'off', 'must_change', 'reset_sent', 'reset_not_sent', 'password_reset'
    ));
  `);
  await knex.raw('select ??.protect_table(?::regclass)', [SCHEMA, `${SCHEMA}.password_resets`]);
  await knex.raw('grant select, insert on ??.password_resets to ??', [SCHEMA, LOGIN.app]);
  await knex.raw('grant update (used_at, updated_at) on ??.password_resets to ??', [
    SCHEMA,
    LOGIN.app,
  ]);
}

export async function down(knex: Knex): Promise<void> {
  await knex.raw(`
    drop table office.password_resets;
    alter table office.sign_ins drop constraint sign_ins_reason;
    alter table office.sign_ins add constraint sign_ins_reason check (reason in (
      'signed_in', 'password_changed', 'unknown', 'wrong_password', 'code_needed', 'wrong_code',
      'locked', 'off', 'must_change'
    ));
  `);
}
