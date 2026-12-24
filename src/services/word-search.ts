import type { Knex } from 'knex';

/**
 * Finding papers and mail by their words, at the office's real size (Batch 37, Sri, 23 Dec 2026: 300 GB,
 * "within 15 seconds"). Shared by Search, "Find it for me", "Ask the office" and the outside AI door.
 *
 * Each way a paper can match is asked of its own index, and the answers are one list of ids. Measured
 * with 80,000 papers: a few hundredths of a second for a rare word, under 3 seconds for a word in every
 * paper. Before, each way was asked again for every paper, and most searches ran out of their 5 seconds.
 */
export const ASKED = `websearch_to_tsquery('english', ?)`;

const office = (tx: Knex | Knex.Transaction, table: string) => tx.withSchema('office').from(table);

/** "%words%" for a letter-for-letter match, with the marks that LIKE reads kept as plain letters. */
export const likeOf = (words: string) => `%${words.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;

/** The ids of every paper of this office whose words, versions, tags, title or number match. */
export function matchingPapers(
  tx: Knex.Transaction,
  q: string,
  campusId: string,
): Knex.QueryBuilder {
  const like = likeOf(q);
  return office(tx, 'document_texts')
    .select('document_id as id')
    .whereRaw(`tsv @@ ${ASKED}`, [q])
    .union(
      // A word only in an older version, or in a version's summary, finds the paper too.
      office(tx, 'version_texts').select('document_id as id').whereRaw(`words @@ ${ASKED}`, [q]),
      office(tx, 'documents').select('id').whereRaw(`tag_words @@ ${ASKED}`, [q]),
      office(tx, 'documents')
        .select('id')
        .where('campus_id', campusId)
        .where(
          (d) =>
            void d
              .whereILike('title', like)
              .orWhereILike('ref_no', like)
              .orWhereILike('party', like),
        ),
    );
}

/** The ids of every mail of this office whose words, subject or sender match. */
export function matchingMail(tx: Knex.Transaction, q: string, campusId: string): Knex.QueryBuilder {
  const like = likeOf(q);
  return office(tx, 'mail_messages')
    .select('id')
    .whereRaw(`tsv @@ ${ASKED}`, [q])
    .union(
      office(tx, 'mail_messages')
        .select('id')
        .where('campus_id', campusId)
        .where((m) => void m.whereILike('subject', like).orWhereILike('sender', like)),
    );
}

/**
 * The office's row security makes the database guess that one paper matches, and it then pairs every
 * paper with every match one by one (over a minute for 25,000 matches). For the rest of this request it
 * joins whole lists instead, which is right for one match and for 80,000.
 */
export async function joinWholeLists(tx: Knex.Transaction): Promise<void> {
  await tx.raw('set local enable_nestloop = off');
}

/**
 * Up to this many matching papers, the words of each are weighed to order them; above it, the title, the
 * tags and the newest first. Not an office rule: how much work one search may do.
 */
export const WEIGH_WORDS_UP_TO = 3000;

/**
 * How well a paper matches, for a query that has the list of matches as `hits`, papers as `documents`
 * and their words as `document_texts`: the title first, then the tags, then the words of the file.
 */
export function rankOf(tx: Knex.Transaction, q: string): Knex.Raw {
  return tx.raw(
    `(case when documents.title ilike ? then 2 else 0 end
      + ts_rank(documents.tag_words, ${ASKED}) * 2
      + case when (select count(*) from hits) > ${WEIGH_WORDS_UP_TO} then 0
          else coalesce(ts_rank(document_texts.tsv, ${ASKED}), 0) end)`,
    [likeOf(q), q, q],
  );
}

/** Whether this database lets search use its word indexes (see `scripts/db/lib/bootstrap.ts`). */
export async function searchCanUseItsIndex(db: Knex): Promise<boolean> {
  try {
    const rows = await db.raw<{ rows: { proleakproof: boolean }[] }>(
      "select proleakproof from pg_catalog.pg_proc where oid = 'pg_catalog.ts_match_vq(tsvector, tsquery)'::regprocedure",
    );
    return rows.rows[0]?.proleakproof === true;
  } catch {
    return true; // The database cannot be asked yet: nothing is said.
  }
}
