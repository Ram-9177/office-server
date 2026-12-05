import type { Knex } from 'knex';
import { LOGIN, SCHEMA } from '../knex';

/**
 * Set up and connect from the app, never the server (Batch 16, Sri, 5 December 2026).
 *
 * `office.instance`: which office this server serves, written once by the first-visit setup page.
 * It is the one table outside row-level security: the sign-in must know the office before anyone has a
 * pass. It holds ids, the office's name and a moment, and nothing about a person. The app login may read
 * it and write its one row; nobody may change or delete it.
 *
 * `office.connections`: Microsoft 365 and AI, as an admin pasted them. A key is kept only sealed
 * (`secret_sealed`), with its last four letters to show; protected by row-level security like every
 * business table.
 *
 * The setup makes the office itself, so the app login may now add a row to the copy of the offices,
 * and set its name.
 */
export async function up(knex: Knex): Promise<void> {
  await knex.raw(`
    create table office.instance (
      id smallint primary key default 1,
      org_id uuid not null,
      campus_id uuid not null,
      office_name text not null,
      set_up_at timestamptz not null default now(),
      constraint instance_only_one check (id = 1),
      constraint instance_name_not_blank check (btrim(office_name) <> '')
    );
  `);
  await knex.raw('grant select, insert on ??.instance to ??', [SCHEMA, LOGIN.app]);

  await knex.raw(`
    create table office.connections (
      id uuid primary key default gen_random_uuid(),
      org_id uuid not null,
      campus_id uuid not null,
      kind text not null,
      enabled boolean not null default false,
      settings jsonb not null default '{}'::jsonb,
      secret_sealed text,
      secret_hint text,
      secret_set_at timestamptz,
      secret_expires_on date,
      checked_at timestamptz,
      check_ok boolean,
      check_message text,
      updated_by uuid,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      constraint connections_campus_of_the_organisation
        foreign key (campus_id, org_id) references office.shadow_campuses (id, org_id),
      constraint connections_kind check (kind in ('microsoft', 'ai')),
      constraint connections_settings_is_an_object check (jsonb_typeof(settings) = 'object')
    );
    create unique index connections_one_per_kind on office.connections (campus_id, kind);
  `);
  await knex.raw('select ??.protect_table(?::regclass)', [SCHEMA, `${SCHEMA}.connections`]);
  await knex.raw('grant select, insert, update on ??.connections to ??', [SCHEMA, LOGIN.app]);
  await knex.raw('grant insert on ??.shadow_campuses to ??', [SCHEMA, LOGIN.app]);
  await knex.raw('grant update (name, updated_at) on ??.shadow_campuses to ??', [
    SCHEMA,
    LOGIN.app,
  ]);
}

export async function down(knex: Knex): Promise<void> {
  await knex.raw('revoke insert, update on ??.shadow_campuses from ??', [SCHEMA, LOGIN.app]);
  await knex.raw('drop table ??.connections', [SCHEMA]);
  await knex.raw('drop table ??.instance', [SCHEMA]);
}
