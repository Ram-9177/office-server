import type { Knex } from 'knex';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { inScope } from '../../src/db/scope';
import { PERSON } from '../../src/db/seeds/people-and-structure';
import { searchCanUseItsIndex } from '../../src/services/word-search';
import { readFileSync } from 'node:fs';
import { appOfTestDb, scopeOf, superuserOfTestDb } from './support';

/**
 * Batch 37: search at the office's real size. With 80,000 papers nearly every search ran out of its 5
 * seconds, because the office's row security kept the word indexes from being used. These tests hold
 * the two things that let them be used: the database marks the word match leak-proof, and every word
 * index is on a column, not an expression.
 */
let app: Knex;
let root: Knex;
beforeAll(() => {
  app = appOfTestDb();
  root = superuserOfTestDb();
});
afterAll(async () => {
  await Promise.all([app.destroy(), root.destroy()]);
});

describe('search can use its word indexes under row security', () => {
  it('the test database marks the word match leak-proof, as db:up and deploy/update.sh do', async () => {
    expect(await searchCanUseItsIndex(root)).toBe(true);
  });

  it('under row security, a word is found through its index, not by reading every row', async () => {
    // A table made and protected the way every office table is, with 5,000 rows and an index on its words.
    await root.raw(
      `
      drop table if exists office.test_words;
      create table office.test_words (
        id uuid primary key default gen_random_uuid(),
        org_id uuid not null, campus_id uuid not null,
        body text not null,
        words tsvector generated always as (to_tsvector('english', body)) stored,
        created_at timestamptz not null default now(), updated_at timestamptz not null default now()
      );
      select office.protect_table('office.test_words');
      grant select on office.test_words to office_app;
      create index test_words_kept on office.test_words using gin (words);`,
    );
    await root.raw(
      `insert into office.test_words (org_id, campus_id, body)
         select ?, ?, 'paper ' || g || case when g % 500 = 0 then ' hostel' else '' end
         from generate_series(1, 5000) g`,
      [PERSON.anand.orgId, PERSON.anand.campusId],
    );
    await root.raw('analyze office.test_words');
    try {
      const plan = await inScope(app, scopeOf(PERSON.anand), async (trx) => {
        const rows = await trx.raw<{ rows: { 'QUERY PLAN': string }[] }>(
          `explain select id from office.test_words where words @@ websearch_to_tsquery('english', 'hostel')`,
        );
        return rows.rows.map((row) => row['QUERY PLAN']).join('\n');
      });
      expect(plan).toContain('test_words_kept');
      expect(plan).not.toContain('Seq Scan');
    } finally {
      await root.raw('drop table if exists office.test_words');
    }
  });

  it.each([
    ['the words of a paper', 'document_texts', 'tsv'],
    ['the words of each version', 'version_texts', 'words'],
    ['the tags of a paper', 'documents', 'tag_words'],
    ['the words of a mail', 'mail_messages', 'tsv'],
  ])(
    '%s have an index on a column of their own, not on an expression',
    async (_, table, column) => {
      const found = await root.raw<{ rows: { indexdef: string }[] }>(
        "select indexdef from pg_indexes where schemaname = 'office' and tablename = ? and indexdef like '%USING gin%'",
        [table],
      );
      expect(found.rows.map((row) => row.indexdef)).toEqual([
        expect.stringContaining(`USING gin (${column})`),
      ]);
    },
  );
  it('every place that makes or updates a database marks it: practice, tests, server setup, each deploy', () => {
    const line = 'alter function pg_catalog.ts_match_vq(tsvector, tsquery) leakproof';
    expect(readFileSync('scripts/db/lib/bootstrap.ts', 'utf8')).toContain(line);
    expect(readFileSync('scripts/db/fresh-check.ts', 'utf8')).toContain('letSearchUseItsIndex');
    expect(readFileSync('deploy/server-setup.sh', 'utf8')).toContain(line);
    expect(readFileSync('deploy/update.sh', 'utf8')).toContain(line);
  });
});
