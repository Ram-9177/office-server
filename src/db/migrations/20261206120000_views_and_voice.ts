import type { Knex } from 'knex';
import { LOGIN, SCHEMA } from '../knex';

/**
 * Batch 19 (Sri, 6 December 2026): "what changed since last", and voice notes in any language.
 *
 * `office.paper_views`: the version of each paper a person last read in the app, so the paper can open
 * on "what changed since you last looked". One line per person and paper, moved on at each look.
 *
 * `office.voice_clips`: a recording, as it was turned into words. The sound itself is in the vault
 * (law 8); the database keeps where it is, its length, and what the AI heard, in the language spoken and
 * in English. Kept as recorded: never changed.
 *
 * `office.voice_notes`: a note left on a paper or a Matter, with its clip and the words as the person
 * checked them. Never changed or deleted, like the history.
 */
export async function up(knex: Knex): Promise<void> {
  await knex.raw(`
    create table office.paper_views (
      id uuid primary key default gen_random_uuid(),
      org_id uuid not null,
      campus_id uuid not null,
      user_id uuid not null,
      document_id uuid not null,
      version_n integer not null,
      seen_at timestamptz not null,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      constraint paper_views_id_org_id_unique unique (id, org_id),
      constraint paper_views_campus_of_the_organisation
        foreign key (campus_id, org_id) references office.shadow_campuses (id, org_id),
      constraint paper_views_document foreign key (document_id, org_id)
        references office.documents (id, org_id),
      constraint paper_views_once unique (org_id, user_id, document_id),
      constraint paper_views_version_is_real check (version_n >= 1)
    );

    create table office.voice_clips (
      id uuid primary key default gen_random_uuid(),
      org_id uuid not null,
      campus_id uuid not null,
      by_user uuid not null,
      document_id uuid,
      matter_id uuid,
      vault_item_id text not null,
      mime text not null,
      bytes integer not null,
      language text not null,
      heard text not null,
      english text,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      constraint voice_clips_id_org_id_unique unique (id, org_id),
      constraint voice_clips_campus_of_the_organisation
        foreign key (campus_id, org_id) references office.shadow_campuses (id, org_id),
      constraint voice_clips_document foreign key (document_id, org_id)
        references office.documents (id, org_id),
      constraint voice_clips_matter foreign key (matter_id, org_id)
        references office.matters (id, org_id),
      constraint voice_clips_on_one_thing check ((document_id is null) <> (matter_id is null))
    );

    create table office.voice_notes (
      id uuid primary key default gen_random_uuid(),
      org_id uuid not null,
      campus_id uuid not null,
      clip_id uuid not null,
      document_id uuid,
      matter_id uuid,
      by_user uuid not null,
      by_role text not null,
      language text not null,
      text text not null,
      english text,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      constraint voice_notes_id_org_id_unique unique (id, org_id),
      constraint voice_notes_campus_of_the_organisation
        foreign key (campus_id, org_id) references office.shadow_campuses (id, org_id),
      constraint voice_notes_clip foreign key (clip_id, org_id)
        references office.voice_clips (id, org_id),
      constraint voice_notes_clip_once unique (org_id, clip_id),
      constraint voice_notes_document foreign key (document_id, org_id)
        references office.documents (id, org_id),
      constraint voice_notes_matter foreign key (matter_id, org_id)
        references office.matters (id, org_id),
      constraint voice_notes_on_one_thing check ((document_id is null) <> (matter_id is null)),
      constraint voice_notes_text_is_said check (char_length(text) between 1 and 20000)
    );
    create index voice_notes_of_a_paper on office.voice_notes (document_id) where document_id is not null;
    create index voice_notes_of_a_matter on office.voice_notes (matter_id) where matter_id is not null;
  `);
  for (const table of ['paper_views', 'voice_clips', 'voice_notes']) {
    await knex.raw('select ??.protect_table(?::regclass)', [SCHEMA, `${SCHEMA}.${table}`]);
  }
  await knex.raw('select ??.append_only(?::regclass)', [SCHEMA, `${SCHEMA}.voice_clips`]);
  await knex.raw('select ??.append_only(?::regclass)', [SCHEMA, `${SCHEMA}.voice_notes`]);
  await knex.raw('grant select, insert, update on ??.paper_views to ??', [SCHEMA, LOGIN.app]);
  await knex.raw('grant select, insert on ??.voice_clips to ??', [SCHEMA, LOGIN.app]);
  await knex.raw('grant select, insert on ??.voice_notes to ??', [SCHEMA, LOGIN.app]);
}

export async function down(knex: Knex): Promise<void> {
  await knex.raw(
    'drop table office.voice_notes; drop table office.voice_clips; drop table office.paper_views;',
  );
}
