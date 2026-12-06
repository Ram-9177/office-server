import type { Knex } from 'knex';
import { LOGIN, SCHEMA } from '../knex';

/**
 * Editing sessions for "Who changed what" (batch 8).
 *
 * When Word's Track Changes is on, Word records the author inside the `.docx` XML. For Excel, PDFs,
 * or Word files edited with Track Changes off, pressing "Open to edit" in the app writes a session
 * row here so comparisons know who had the file open in that window. It only grows.
 */
export async function up(knex: Knex): Promise<void> {
  await knex.raw(`
    create table office.edit_sessions (
      id uuid primary key default gen_random_uuid(),
      org_id uuid not null,
      campus_id uuid not null,
      document_id uuid not null,
      user_id uuid not null,
      opened_at timestamptz not null,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      constraint edit_sessions_id_org_id_unique unique (id, org_id),
      constraint edit_sessions_campus_of_the_organisation
        foreign key (campus_id, org_id) references office.shadow_campuses (id, org_id),
      constraint edit_sessions_document
        foreign key (document_id, org_id) references office.documents (id, org_id)
    );
    create index edit_sessions_of_a_document
      on office.edit_sessions (org_id, document_id, opened_at desc);
  `);

  await knex.raw('select ??.protect_table(?::regclass)', [SCHEMA, `${SCHEMA}.edit_sessions`]);
  await knex.raw('select ??.append_only(?::regclass)', [SCHEMA, `${SCHEMA}.edit_sessions`]);
  await knex.raw('grant select, insert on ??.edit_sessions to ??', [SCHEMA, LOGIN.app]);
}

export async function down(knex: Knex): Promise<void> {
  await knex.raw('drop table office.edit_sessions;');
}
