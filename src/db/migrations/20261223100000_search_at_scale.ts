import type { Knex } from 'knex';

/**
 * Batch 37: search at the office's real size (Sri, 23 Dec 2026: 300 GB, "within 15 seconds").
 *
 * Measured with 80,000 papers, nearly every search ran out of its 5 seconds. Row-level security lets an
 * index answer only a question whose every function is leak-proof, and these two indexes were built on
 * an expression (`to_tsvector(...)`), which is not: so the words of every version were worked out again
 * for every search. Each now keeps its words in a column of its own, worked out once when the row is
 * written, as `document_texts.tsv` always did. With the word match marked leak-proof (`db:up` and
 * `deploy/update.sh`), a search asks the indexes and reads only the papers that match.
 */
export async function up(knex: Knex): Promise<void> {
  await knex.raw(`
    alter table office.documents add column tag_words tsvector generated always as (
      to_tsvector('english', title || ' ' || coalesce(party, '') || ' ' || coalesce(ref_no, '') || ' ' || coalesce(summary, ''))
    ) stored;
    create index documents_tag_words_kept on office.documents using gin (tag_words);
    drop index office.documents_tag_words;

    alter table office.version_texts add column words tsvector generated always as (
      to_tsvector('english', coalesce(body, '') || ' ' || coalesce(summary, ''))
    ) stored;
    create index version_texts_words_kept on office.version_texts using gin (words);
    drop index office.version_texts_words;

    analyze office.documents;
    analyze office.version_texts;
  `);
}

export async function down(knex: Knex): Promise<void> {
  await knex.raw(`
    create index version_texts_words on office.version_texts
      using gin (to_tsvector('english', coalesce(body, '') || ' ' || coalesce(summary, '')));
    drop index office.version_texts_words_kept;
    alter table office.version_texts drop column words;
    create index documents_tag_words on office.documents using gin (
      to_tsvector('english', title || ' ' || coalesce(party, '') || ' ' || coalesce(ref_no, '') || ' ' || coalesce(summary, ''))
    );
    drop index office.documents_tag_words_kept;
    alter table office.documents drop column tag_words;
  `);
}
