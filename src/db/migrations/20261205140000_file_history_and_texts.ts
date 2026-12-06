import type { Knex } from 'knex';
import { LOGIN, SCHEMA } from '../knex';

/**
 * Every paper's own history, and search over every version (Batch 17, Sri, 5 December 2026).
 *
 * An editing session now keeps the role it was opened as. A version keeps how it came (`how`: the
 * Inbox, a save in the app, a save in Word, a change made in the preview, or one made with the AI), the
 * role of the person who saved it, and the Microsoft account Word saved it under. A Word save that the
 * app cannot tie to a person keeps the account alone: it is never given to someone by guess.
 *
 * `office.version_texts`: the words of each version and its summary, so that a word only in an old
 * version is still found. It is written by the heartbeat and may be written again (a better reading);
 * it describes a file and holds no act, so it is not append-only.
 */
export async function up(knex: Knex): Promise<void> {
  await knex.raw(`
    alter table office.edit_sessions
      add column assignment_id uuid,
      add column role text;
    alter table office.versions
      add column how text,
      add column saved_role text,
      add column saved_assignment_id uuid,
      add column word_account text,
      add constraint versions_how check (how is null or how in ('inbox', 'app', 'word', 'preview', 'ai'));
    create table office.version_texts (
      id uuid primary key default gen_random_uuid(),
      org_id uuid not null,
      campus_id uuid not null,
      document_id uuid not null,
      version_id uuid not null,
      state text not null,
      body text,
      summary text,
      summary_by text,
      read_at timestamptz not null,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      constraint version_texts_id_org_id_unique unique (id, org_id),
      constraint version_texts_one_per_version unique (org_id, version_id),
      constraint version_texts_campus_of_the_organisation
        foreign key (campus_id, org_id) references office.shadow_campuses (id, org_id),
      constraint version_texts_document
        foreign key (document_id, org_id) references office.documents (id, org_id),
      constraint version_texts_version
        foreign key (version_id, org_id) references office.versions (id, org_id),
      constraint version_texts_state check (state in ('read', 'unreadable', 'too_big'))
    );
    create index version_texts_words on office.version_texts
      using gin (to_tsvector('english', coalesce(body, '') || ' ' || coalesce(summary, '')));
    create index version_texts_of_a_document on office.version_texts (org_id, document_id);
  `);
  await knex.raw('select ??.protect_table(?::regclass)', [SCHEMA, `${SCHEMA}.version_texts`]);
  await knex.raw('grant select, insert, update on ??.version_texts to ??', [SCHEMA, LOGIN.app]);
}

export async function down(knex: Knex): Promise<void> {
  await knex.raw(`
    drop table office.version_texts;
    alter table office.versions
      drop constraint versions_how,
      drop column word_account,
      drop column saved_assignment_id,
      drop column saved_role,
      drop column how;
    alter table office.edit_sessions drop column role, drop column assignment_id;
  `);
}
