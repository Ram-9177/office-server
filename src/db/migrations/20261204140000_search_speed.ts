import type { Knex } from 'knex';

/**
 * Batch 14: search on a year of papers.
 *
 * Measured with 20,000 papers, a search took about 9 seconds: for every paper the database walked the
 * whole of `document_texts_one_per_paper`, whose first column is the office, not the paper. An index that
 * starts with the paper makes that a single step. The tags of a paper also get their own word index,
 * so a word in a title or a tag is found without reading every paper.
 */
export async function up(knex: Knex): Promise<void> {
  await knex.raw(`
    create index document_texts_of_a_paper on office.document_texts (document_id);
    create index documents_tag_words on office.documents using gin (
      to_tsvector('english', title || ' ' || coalesce(party, '') || ' ' || coalesce(ref_no, '') || ' ' || coalesce(summary, ''))
    );
    analyze office.documents;
    analyze office.document_texts;
  `);
}

export async function down(knex: Knex): Promise<void> {
  await knex.raw(`
    drop index office.documents_tag_words;
    drop index office.document_texts_of_a_paper;
  `);
}
