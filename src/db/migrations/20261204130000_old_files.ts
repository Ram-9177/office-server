import type { Knex } from 'knex';

/**
 * Batch 13: scans read by OCR, and old files.
 *
 * The words of a scan read by OCR are kept with the state `ocr`, so the file card can say that OCR may
 * misread a word. Old files become papers of the Legacy room under each Business's "Old files" Matter;
 * they need no new table.
 */
export async function up(knex: Knex): Promise<void> {
  await knex.raw(`
    alter table office.document_texts drop constraint document_texts_state;
    alter table office.document_texts add constraint document_texts_state
      check (state in ('read', 'ocr', 'empty', 'no_reader', 'too_big', 'failed'));
    alter table office.document_texts drop constraint document_texts_words_only_when_read;
    alter table office.document_texts add constraint document_texts_words_only_when_read
      check (state in ('read', 'ocr') or body = '');
  `);
}

export async function down(knex: Knex): Promise<void> {
  await knex.raw(`
    alter table office.document_texts drop constraint document_texts_words_only_when_read;
    alter table office.document_texts add constraint document_texts_words_only_when_read
      check (state = 'read' or body = '');
    alter table office.document_texts drop constraint document_texts_state;
    alter table office.document_texts add constraint document_texts_state
      check (state in ('read', 'empty', 'no_reader', 'too_big', 'failed'));
  `);
}
