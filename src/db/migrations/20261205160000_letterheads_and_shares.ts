import type { Knex } from 'knex';
import { LOGIN, SCHEMA } from '../knex';

/**
 * Letterheads (Batch 17, Sri: "when download give the letterhead selection so that stuff fits"):
 * a Word file with the office's page, margins, header, logo and footer, uploaded once by the records
 * owner or the admin. The file lives in the vault; the row names it. A letterhead is retired, never
 * deleted, so a paper downloaded with it can always say which one it was.
 */
export async function up(knex: Knex): Promise<void> {
  await knex.raw(`
    create table office.letterheads (
      id uuid primary key default gen_random_uuid(),
      org_id uuid not null,
      campus_id uuid not null,
      name text not null,
      vault_item_id text not null,
      fingerprint text not null,
      added_by uuid not null,
      added_at timestamptz not null,
      retired_at timestamptz,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      constraint letterheads_id_org_id_unique unique (id, org_id),
      constraint letterheads_campus_of_the_organisation
        foreign key (campus_id, org_id) references office.shadow_campuses (id, org_id),
      constraint letterheads_name_is_words check (btrim(name) <> '' and length(name) <= 80),
      constraint letterheads_fingerprint_is_sha256 check (fingerprint ~ '^[0-9a-f]{64}$')
    );
    create unique index letterheads_one_name on office.letterheads (org_id, campus_id, lower(name))
      where retired_at is null;
  `);
  await knex.raw('select ??.protect_table(?::regclass)', [SCHEMA, `${SCHEMA}.letterheads`]);
  await knex.raw('grant select, insert, update (retired_at, updated_at) on ??.letterheads to ??', [
    SCHEMA,
    LOGIN.app,
  ]);
}

export async function down(knex: Knex): Promise<void> {
  await knex.raw('drop table office.letterheads;');
}
