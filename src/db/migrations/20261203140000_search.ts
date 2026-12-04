import type { Knex } from 'knex';
import { LOGIN, SCHEMA } from '../knex';

/**
 * Search inside files (the plan, "Search").
 *
 * `office.document_texts`: the words read out of a paper's file, one row per paper, with the
 * fingerprint of the file they were read from: when the file changes, the words are read again. `state`
 * says how the reading went: read, empty, no reader for that kind of file yet, too big, or failed.
 * `tsv` is what the search looks in; the database keeps it in step with the words by itself.
 * The words are a copy: if this table were lost, they are read again from the files.
 */
export async function up(knex: Knex): Promise<void> {
  await knex.raw(`
    create table office.document_texts (
      id uuid primary key default gen_random_uuid(),
      org_id uuid not null,
      campus_id uuid not null,
      document_id uuid not null,
      fingerprint text not null,
      state text not null,
      body text not null default '',
      chars integer not null default 0,
      read_at timestamptz not null,
      tsv tsvector generated always as (to_tsvector('english', left(body, 400000))) stored,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      constraint document_texts_campus_of_the_organisation
        foreign key (campus_id, org_id) references office.shadow_campuses (id, org_id),
      constraint document_texts_document
        foreign key (document_id, org_id) references office.documents (id, org_id),
      constraint document_texts_one_per_paper unique (campus_id, document_id),
      constraint document_texts_state
        check (state in ('read', 'empty', 'no_reader', 'too_big', 'failed')),
      constraint document_texts_fingerprint_is_sha256 check (fingerprint ~ '^[0-9a-f]{64}$'),
      constraint document_texts_words_only_when_read check (state = 'read' or body = '')
    );
    create index document_texts_search on office.document_texts using gin (tsv);
  `);
  await knex.raw('select ??.protect_table(?::regclass)', [SCHEMA, `${SCHEMA}.document_texts`]);
  await knex.raw('grant select, insert on ??.document_texts to ??', [SCHEMA, LOGIN.app]);
  await knex.raw(
    'grant update (fingerprint, state, body, chars, read_at, updated_at) on ??.document_texts to ??',
    [SCHEMA, LOGIN.app],
  );
}

export async function down(knex: Knex): Promise<void> {
  await knex.raw('drop table office.document_texts;');
}
