import type { Knex } from 'knex';
import { LOGIN, SCHEMA } from '../knex';

/**
 * One door for external AI tools (MCP) & research checks (batch 11).
 *
 * `office.ai_apps`: admin-approved AI tools that may connect to this office.
 * `office.ai_connections`: per-person connections, which either the person or admin can switch off.
 * `office.ai_calls`: append-only record of every MCP tool call made into the office.
 */
export async function up(knex: Knex): Promise<void> {
  await knex.raw(`
    create table office.ai_apps (
      id uuid primary key default gen_random_uuid(),
      org_id uuid not null,
      campus_id uuid not null,
      client_key text not null,
      name text not null,
      enabled boolean not null default true,
      created_by uuid not null,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      constraint ai_apps_id_org_id_unique unique (id, org_id),
      constraint ai_apps_campus_of_the_organisation
        foreign key (campus_id, org_id) references office.shadow_campuses (id, org_id),
      constraint ai_apps_key_not_blank check (btrim(client_key) <> ''),
      constraint ai_apps_name_not_blank check (btrim(name) <> '')
    );
    create unique index ai_apps_key_once_per_office
      on office.ai_apps (campus_id, lower(client_key));
  `);

  await knex.raw(`
    create table office.ai_connections (
      id uuid primary key default gen_random_uuid(),
      org_id uuid not null,
      campus_id uuid not null,
      user_id uuid not null,
      app_id uuid not null,
      active boolean not null default true,
      revoked_by uuid,
      revoked_at timestamptz,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      constraint ai_connections_id_org_id_unique unique (id, org_id),
      constraint ai_connections_campus_of_the_organisation
        foreign key (campus_id, org_id) references office.shadow_campuses (id, org_id),
      constraint ai_connections_app
        foreign key (app_id, org_id) references office.ai_apps (id, org_id)
    );
    create unique index ai_connections_user_app_unique
      on office.ai_connections (campus_id, user_id, app_id);
  `);

  await knex.raw(`
    create table office.ai_calls (
      id uuid primary key default gen_random_uuid(),
      org_id uuid not null,
      campus_id uuid not null,
      user_id uuid not null,
      app_id uuid,
      tool_name text not null,
      summary text not null default '',
      allowed boolean not null default true,
      created_at timestamptz not null default now(),
      constraint ai_calls_campus_of_the_organisation
        foreign key (campus_id, org_id) references office.shadow_campuses (id, org_id)
    );
    create index ai_calls_recent_idx
      on office.ai_calls (campus_id, created_at desc);
  `);

  for (const table of ['ai_apps', 'ai_connections', 'ai_calls']) {
    await knex.raw('select ??.protect_table(?::regclass)', [SCHEMA, `${SCHEMA}.${table}`]);
  }
  await knex.raw('select ??.append_only(?::regclass)', [SCHEMA, `${SCHEMA}.ai_calls`]);

  await knex.raw('grant select, insert, update on ??.ai_apps, ??.ai_connections to ??', [
    SCHEMA,
    SCHEMA,
    LOGIN.app,
  ]);
  await knex.raw('grant select, insert on ??.ai_calls to ??', [SCHEMA, LOGIN.app]);
}

export async function down(knex: Knex): Promise<void> {
  await knex.raw(`
    drop table office.ai_calls;
    drop table office.ai_connections;
    drop table office.ai_apps;
  `);
}
