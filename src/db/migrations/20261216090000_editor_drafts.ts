import type { Knex } from 'knex';
import { LOGIN, SCHEMA } from '../knex';

/**
 * Auto-save in the office's editor (Sri, 16 December 2026). While a person writes, what they have
 * typed is kept here a few seconds after they stop, so a closed tab, a lost signal or the sign-out
 * after 15 minutes without use loses nothing. A draft is one person's own: nobody else reads it, it is
 * not a version, and it goes when they save a version or throw it away. It is kept on the server, never
 * in the browser (13 Dec: nothing of the office left in the browser).
 *
 * One draft a person a paper; one draft a person for a new paper not yet saved (document_id null).
 */
export async function up(knex: Knex): Promise<void> {
  await knex.raw(`
    create table office.editor_drafts (
      id uuid primary key default gen_random_uuid(),
      org_id uuid not null,
      campus_id uuid not null,
      user_id uuid not null,
      document_id uuid,
      base_version integer,
      title text,
      doc jsonb not null,
      page jsonb not null,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      constraint editor_drafts_id_org_id_unique unique (id, org_id),
      constraint editor_drafts_campus_of_the_organisation
        foreign key (campus_id, org_id) references office.shadow_campuses (id, org_id),
      constraint editor_drafts_paper
        foreign key (document_id, org_id) references office.documents (id, org_id) on delete cascade,
      constraint editor_drafts_base_for_a_paper
        check ((document_id is null) = (base_version is null)),
      constraint editor_drafts_title_is_short check (title is null or char_length(title) <= 150)
    );
    create unique index editor_drafts_one_a_paper
      on office.editor_drafts (campus_id, user_id, document_id) where document_id is not null;
    create unique index editor_drafts_one_new_paper
      on office.editor_drafts (user_id, campus_id) where document_id is null;
  `);
  await knex.raw('select ??.protect_table(?::regclass)', [SCHEMA, `${SCHEMA}.editor_drafts`]);
  await knex.raw('grant select, insert, update, delete on ??.editor_drafts to ??', [
    SCHEMA,
    LOGIN.app,
  ]);
}

export async function down(knex: Knex): Promise<void> {
  await knex.raw('drop table office.editor_drafts');
}
