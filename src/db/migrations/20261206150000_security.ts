import type { Knex } from 'knex';
import { LOGIN, SCHEMA } from '../knex';

/**
 * Batch 21, security (Sri, 6 December 2026: the 20-point check).
 *
 * `office.logins.passes_valid_from`: a pass made before this moment is no longer taken. Set when the
 * person signs out (every pass of theirs ends), changes their password (every other pass ends), and
 * when the admin resets or switches off the login. A pass is otherwise good for its few hours.
 *
 * `office.ai_uses`: one line for each time a person used the AI, so that one person, or the office in a
 * month, cannot use more than the admin allows. Never changed or deleted.
 */
export async function up(knex: Knex): Promise<void> {
  await knex.raw(`
    alter table office.logins add column passes_valid_from timestamptz;
    create table office.ai_uses (
      id uuid primary key default gen_random_uuid(),
      org_id uuid not null,
      campus_id uuid not null,
      user_id uuid not null,
      what text not null,
      model text not null,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      constraint ai_uses_id_org_id_unique unique (id, org_id),
      constraint ai_uses_campus_of_the_organisation
        foreign key (campus_id, org_id) references office.shadow_campuses (id, org_id),
      constraint ai_uses_what_is_short check (char_length(what) between 1 and 40)
    );
    create index ai_uses_by_person on office.ai_uses (user_id, created_at desc);
    create index ai_uses_by_office on office.ai_uses (campus_id, created_at desc);
  `);
  await knex.raw('grant update (passes_valid_from) on ??.logins to ??', [SCHEMA, LOGIN.app]);
  await knex.raw('select ??.protect_table(?::regclass)', [SCHEMA, `${SCHEMA}.ai_uses`]);
  await knex.raw('select ??.append_only(?::regclass)', [SCHEMA, `${SCHEMA}.ai_uses`]);
  await knex.raw('grant select, insert on ??.ai_uses to ??', [SCHEMA, LOGIN.app]);
}

export async function down(knex: Knex): Promise<void> {
  await knex.raw(
    'drop table office.ai_uses; alter table office.logins drop column passes_valid_from;',
  );
}
