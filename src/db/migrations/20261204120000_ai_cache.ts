import type { Knex } from 'knex';
import { LOGIN, SCHEMA } from '../knex';

/**
 * In-app AI cache (batch 12): caches tag suggestions and change summaries by file fingerprint so the
 * server never repeats the same model call for the exact same content.
 */
export async function up(knex: Knex): Promise<void> {
  await knex.raw(`
    create table office.ai_cache (
      id uuid primary key default gen_random_uuid(),
      org_id uuid not null,
      campus_id uuid not null,
      kind text not null,
      fingerprint text not null,
      payload jsonb not null,
      created_by uuid not null,
      created_at timestamptz not null default now(),
      constraint ai_cache_campus_of_the_organisation
        foreign key (campus_id, org_id) references office.shadow_campuses (id, org_id),
      constraint ai_cache_kind_is_known check (kind in ('tags', 'summary'))
    );
    create unique index ai_cache_unique_key
      on office.ai_cache (campus_id, kind, fingerprint);
  `);

  await knex.raw('select ??.protect_table(?::regclass)', [SCHEMA, `${SCHEMA}.ai_cache`]);
  await knex.raw('grant select, insert on ??.ai_cache to ??', [SCHEMA, LOGIN.app]);
}

export async function down(knex: Knex): Promise<void> {
  await knex.raw('drop table office.ai_cache;');
}
