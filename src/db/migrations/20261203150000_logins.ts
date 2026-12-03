import type { Knex } from 'knex';
import { LOGIN, SCHEMA } from '../knex';

/**
 * The office's own sign-in (the plan, "People sign in to the web app with its own logins").
 *
 * `office.logins`: one per person who may sign in. The login name, the password as a slow one-way hash
 * (never the password), whether it must be changed at the next sign-in, the authenticator's key, and
 * how many wrong tries in a row (after five the login rests for fifteen minutes). A login is never
 * removed: it is switched off.
 *
 * `office.sign_ins`: every try at signing in, right or wrong, with the moment and the reason. It only grows.
 */
export async function up(knex: Knex): Promise<void> {
  await knex.raw(`
    create table office.logins (
      id uuid primary key default gen_random_uuid(),
      org_id uuid not null,
      campus_id uuid not null,
      user_id uuid not null,
      login text not null,
      password_hash text not null,
      must_change boolean not null default true,
      totp_secret text,
      totp_pending text,
      totp_last_step bigint,
      failed integer not null default 0,
      locked_until timestamptz,
      off_at timestamptz,
      off_by uuid,
      password_set_at timestamptz not null,
      last_sign_in_at timestamptz,
      created_by uuid not null,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      constraint logins_campus_of_the_organisation
        foreign key (campus_id, org_id) references office.shadow_campuses (id, org_id),
      constraint logins_one_per_person unique (campus_id, user_id),
      constraint logins_name_once unique (campus_id, login),
      constraint logins_name_is_plain check (login ~ '^[a-z0-9][a-z0-9._@-]{2,79}$'),
      constraint logins_hash_is_scrypt check (password_hash ~ '^scrypt\\$'),
      constraint logins_failed_counts_up check (failed >= 0),
      constraint logins_off_says_who check ((off_at is null) = (off_by is null))
    );

    create table office.sign_ins (
      id uuid primary key default gen_random_uuid(),
      org_id uuid not null,
      campus_id uuid not null,
      login_id uuid,
      at timestamptz not null,
      ok boolean not null,
      reason text not null,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      constraint sign_ins_campus_of_the_organisation
        foreign key (campus_id, org_id) references office.shadow_campuses (id, org_id),
      constraint sign_ins_reason check (reason in (
        'signed_in', 'password_changed', 'unknown', 'wrong_password', 'code_needed', 'wrong_code',
        'locked', 'off', 'must_change'
      ))
    );
    create index sign_ins_of_a_login on office.sign_ins (org_id, login_id, at desc);
  `);
  for (const table of ['logins', 'sign_ins']) {
    await knex.raw('select ??.protect_table(?::regclass)', [SCHEMA, `${SCHEMA}.${table}`]);
  }
  await knex.raw('select ??.append_only(?::regclass)', [SCHEMA, `${SCHEMA}.sign_ins`]);
  await knex.raw('grant select, insert on ??.logins, ??.sign_ins to ??', [
    SCHEMA,
    SCHEMA,
    LOGIN.app,
  ]);
  // The login name and the person never change: a new name is a new login.
  await knex.raw(
    `grant update (password_hash, must_change, totp_secret, totp_pending, totp_last_step, failed,
       locked_until, off_at, off_by, password_set_at, last_sign_in_at, updated_at)
     on ??.logins to ??`,
    [SCHEMA, LOGIN.app],
  );
}

export async function down(knex: Knex): Promise<void> {
  await knex.raw(`
    drop table office.sign_ins;
    drop table office.logins;
  `);
}
