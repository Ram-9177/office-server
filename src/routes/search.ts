import type { Knex } from 'knex';
import { z } from 'zod';
import type { Vault } from '../vault';
import { mailReaderOf } from '../services/mail-reach';
import { OFFICE_CATALOGUE } from '../access';
import { input, paged } from '../http/input';
import { route, type RouteDefinition } from '../http/route';
import { businesses, placeOfBusiness, tidy, type BusinessRow } from '../services/businesses';
import { mailMessages, showMail, visibleMail, type MailMessageRow } from '../mail';
import { DOC_TYPES } from '../services/kinds';
import { pageOf, withinReach } from '../services/reach';
import { registerEntries, showEntry, type RegisterRow } from '../services/registers';
import { documents, type DocumentRow } from '../services/documents';
import { joinWholeLists, matchingMail, matchingPapers, rankOf } from '../services/word-search';

/**
 * Search (the plan, "Search"): one box over the papers and the registers.
 *
 * A paper is found by its title, its tags and the words inside its file; a line of a register by who,
 * what and its numbers. A person finds only what they may open: the same reach as the lists, the
 * Confidential room only where it opens for them, and never a deleted draft. What is not theirs to see
 * is not counted either, so the number of results gives nothing away.
 */
type Found = DocumentRow & {
  business_code: string;
  business_name: string;
  matter_title: string;
  rank: number;
  snippet: string | null;
  text_state: string | null;
};

/**
 * The paper's own columns, as a list: never \`documents.*\`, which since Batch 37 also holds the words of
 * its tags, kept for the index and of no use to the screen.
 */
const PAPER_COLUMNS = [
  'documents.id',
  'documents.title',
  'documents.ext',
  'documents.doc_type',
  'documents.room',
  'documents.status',
  'documents.current_revision',
  'documents.party',
  'documents.ref_no',
  'documents.business_id',
  'documents.matter_id',
  'documents.summary',
  'documents.updated_at',
] as const;

/** How long Search waits for Microsoft's own search before going on without it (Batch 37). */
export const MICROSOFT_SEARCH_MS = 3000;

/**
 * The vault items Microsoft's own search finds for these words, but only while some papers of this office
 * wait to have their words read: once every file is read, the office's own indexes find everything, and
 * no call to Microsoft is made. A slow or failing Microsoft is waited for 3 seconds at most.
 */
async function foundByMicrosoft(
  tx: Knex.Transaction,
  vault: Vault,
  words: string,
  campusId: string,
): Promise<string[]> {
  if (vault.search === undefined) return [];
  const waiting = await documents(tx)
    .leftJoin('document_texts', 'document_texts.document_id', 'documents.id')
    .where('documents.campus_id', campusId)
    .whereNull('documents.removed_at')
    .whereNull('document_texts.id')
    .first<{ id: string } | undefined>('documents.id');
  if (waiting === undefined) return [];
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<string[]>((done) => {
    timer = setTimeout(() => done([]), MICROSOFT_SEARCH_MS);
  });
  try {
    return await Promise.race([vault.search(words).catch(() => []), late]);
  } finally {
    clearTimeout(timer);
  }
}

/** Up to this many papers holding the words in order, an exact search also checks them letter by letter. */
const CHECK_LETTERS_UP_TO = 3000;

/** Marks around the words that matched, in a snippet. The screen turns them into emphasis. */
export const MARK = { start: '⟦', stop: '⟧' } as const;

interface VersionHit {
  document_id: string;
  n: number;
  saved_at: Date;
  saved_role: string | null;
  saved_by_name: string | null;
  summary: string | null;
  snippet: string | null;
}

/** Mails found are paged on their own, this many at a time (Batch 17: all of them, not the first five). */
export const MAIL_PAGE = 10;

export const SEARCH_ROUTES: RouteDefinition[] = [
  route({
    method: 'get',
    path: '/search',
    permission: 'office.search.use',
    kind: 'read',
    input: {
      query: paged({
        q: z
          .string({ error: 'Type what you are looking for.' })
          .transform(tidy)
          .pipe(
            z
              .string()
              .min(2, { error: 'Type at least two letters to look for.' })
              .max(120, { error: 'Keep what you look for under 120 letters.' }),
          ),
        businessId: input.id('Pick a Business from the list.').optional(),
        // Exact: the words letter for letter, as typed (Batch 17), in names, words, summaries and mails.
        exact: z.enum(['true', 'false']).optional(),
        // The page of the matching mails, which are paged on their own.
        mailPage: z.coerce.number().int().min(1).max(10_000).optional(),
      }),
    },
    async work({ tx, user, query, access, vault }) {
      const reach = access.reachIn(user.campusId);
      const within = await withinReach(
        businesses(tx).where('campus_id', user.campusId),
        reach,
        'id',
        'limited',
      ).select<BusinessRow[]>('*');
      const openRooms = within
        .filter((each) => access.may('office.confidential.open', placeOfBusiness(each)))
        .map((each) => each.id);
      const withRegister = within
        .filter((each) => access.may('office.register.view', placeOfBusiness(each)))
        .map((each) => each.id);

      const like = `%${query.q.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;
      const asked = `websearch_to_tsquery('english', ?)`;
      const exact = query.exact === 'true';
      // Exact: the words in that order, letter for letter. The word index finds the papers that hold
      // them in that order, then only those are read letter for letter (Batch 37: reading every paper's
      // words letter for letter took seconds at the office's real size).
      const inOrder = `phraseto_tsquery('english', ?)`;
      const hasWords = `numnode(${inOrder}) > 0`;
      const office = (table: string) => tx.withSchema('office').from(table);
      // Letter for letter is checked only where few papers hold the words in that order: reading
      // thousands of papers letter by letter took more than 5 seconds (Batch 37). Above that, the words
      // in that order (any ending: "hostel" finds "hostels") is the answer.
      const letterForLetter =
        exact &&
        Number(
          (
            await office('document_texts')
              .whereRaw(`${hasWords} and tsv @@ ${inOrder}`, [query.q, query.q])
              .count<{ n: string }[]>('* as n')
          )[0]?.n ?? 0,
        ) <= CHECK_LETTERS_UP_TO;

      /**
       * Every paper that matches, each way of matching asked of its own index (Batch 37). Together they
       * are one list, joined to the papers once; before, each way was asked again for every paper.
       */
      const matching = exact
        ? office('document_texts')
            .select('document_id as id')
            .whereRaw(`${hasWords} and tsv @@ ${inOrder}`, [query.q, query.q])
            .modify((d) => void (letterForLetter && d.whereILike('body', like)))
            .union(
              office('version_texts')
                .select('document_id as id')
                .whereRaw(`${hasWords} and words @@ ${inOrder}`, [query.q, query.q])
                .modify(
                  (v) =>
                    void (
                      letterForLetter &&
                      v.where((w) => void w.whereILike('body', like).orWhereILike('summary', like))
                    ),
                ),
              office('documents')
                .select('id')
                .where('campus_id', user.campusId)
                .where(
                  (d) =>
                    void d
                      .whereILike('title', like)
                      .orWhereILike('ref_no', like)
                      .orWhereILike('party', like)
                      .orWhereILike('summary', like),
                ),
            )
        : matchingPapers(tx, query.q, user.campusId);
      // While files are still being read (300 GB coming in), Microsoft's own search finds the ones the
      // server has not read yet, by their name and the words Microsoft read (Batch 37).
      const notReadYet = exact ? [] : await foundByMicrosoft(tx, vault, query.q, user.campusId);
      if (notReadYet.length > 0) {
        void matching.union(office('documents').select('id').whereIn('vault_item_id', notReadYet));
      }

      await joinWholeLists(tx);
      const papers = documents(tx)
        .with('hits', matching)
        .join('businesses', 'businesses.id', 'documents.business_id')
        .join('matters', 'matters.id', 'documents.matter_id')
        .leftJoin('document_texts', 'document_texts.document_id', 'documents.id')
        .where('documents.campus_id', user.campusId)
        .whereNull('documents.removed_at')
        .whereIn('documents.id', tx.select('id').from('hits'))
        .modify((q) => {
          withinReach(q, reach);
          void q.andWhere((either) => {
            void either
              .whereNot('documents.room', 'confidential')
              .orWhereIn('documents.business_id', openRooms);
          });
          if (query.businessId !== undefined) {
            void q.where('documents.business_id', query.businessId);
          }
        });
      // A match in the title or the tags comes before a match in the words of the file.
      const rank = tx.raw('? as rank', [rankOf(tx, query.q)]);
      // One pass: the page and the count of all matches together (a year of papers made two passes slow).
      const rows = await papers
        .clone()
        .orderBy([
          { column: 'rank', order: 'desc' },
          { column: 'documents.updated_at', order: 'desc' },
          { column: 'documents.id', order: 'asc' },
        ])
        .limit(query.pageSize)
        .offset((query.page - 1) * query.pageSize)
        .select<(Found & { full_count: string })[]>(
          ...PAPER_COLUMNS,
          'businesses.code as business_code',
          'businesses.name as business_name',
          'matters.title as matter_title',
          'document_texts.state as text_state',
          rank,
          tx.raw('count(*) over () as full_count'),
        );
      // Where the words were found, worked out only for the papers on this page (Batch 37: for every
      // match, it took longer than the search itself).
      const snippets =
        exact || rows.length === 0
          ? []
          : await office('document_texts')
              .whereIn(
                'document_id',
                rows.map((row) => row.id),
              )
              .whereRaw(`tsv @@ ${asked}`, [query.q])
              .select<{ document_id: string; snippet: string }[]>(
                'document_id',
                tx.raw(
                  `ts_headline('english', left(body, 400000), ${asked},
                     'MaxWords=28, MinWords=12, MaxFragments=1, StartSel=${MARK.start}, StopSel=${MARK.stop}') as snippet`,
                  [query.q],
                ),
              );
      for (const row of rows) {
        row.snippet = snippets.find((each) => each.document_id === row.id)?.snippet ?? null;
      }
      // A page past the last one holds no row to read the count from: count then, once.
      const total =
        rows[0] !== undefined
          ? Number(rows[0].full_count)
          : query.page === 1
            ? 0
            : (await pageOf<Found>(papers, { page: 1, pageSize: 1 }, ['documents.id'])).total;

      // For each paper found: its newest summary, and every version whose words or summary match (Batch 17).
      const ids = rows.map((row) => row.id);
      const versionHits =
        ids.length === 0
          ? []
          : await tx
              .withSchema('office')
              .from('version_texts')
              .join('versions', 'versions.id', 'version_texts.version_id')
              .leftJoin('shadow_users', 'shadow_users.id', 'versions.saved_by')
              .whereIn('version_texts.document_id', ids)
              .modify((q) => {
                if (exact) {
                  void q.where(
                    (v) =>
                      void v
                        .whereILike('version_texts.body', like)
                        .orWhereILike('version_texts.summary', like),
                  );
                } else void q.whereRaw(`version_texts.words @@ ${asked}`, [query.q]);
              })
              .orderBy([
                { column: 'version_texts.document_id' },
                { column: 'versions.n', order: 'desc' },
              ])
              .select<VersionHit[]>(
                'version_texts.document_id',
                'versions.n',
                'versions.saved_at',
                'versions.saved_role',
                'shadow_users.display_name as saved_by_name',
                'version_texts.summary',
                tx.raw(
                  exact
                    ? `null::text as snippet`
                    : `ts_headline('english', left(coalesce(version_texts.body, ''), 400000), ${asked}, 'MaxWords=24, MinWords=10, MaxFragments=1, StartSel=${MARK.start}, StopSel=${MARK.stop}') as snippet`,
                  exact ? [] : [query.q],
                ),
              );
      const newestSummaries =
        ids.length === 0
          ? []
          : await tx
              .withSchema('office')
              .from('version_texts')
              .join('versions', 'versions.id', 'version_texts.version_id')
              .whereIn('version_texts.document_id', ids)
              .whereNotNull('version_texts.summary')
              .distinctOn('version_texts.document_id')
              .orderBy([
                { column: 'version_texts.document_id' },
                { column: 'versions.n', order: 'desc' },
              ])
              .select<{ document_id: string; summary: string; n: number }[]>(
                'version_texts.document_id',
                'version_texts.summary',
                'versions.n',
              );

      // The lines of the registers that match, newest first: the first few, and how many there are.
      const lines = registerEntries(tx)
        .join('businesses', 'businesses.id', 'register_entries.business_id')
        .where('register_entries.campus_id', user.campusId)
        .whereIn('register_entries.business_id', withRegister)
        .modify((q) => {
          void q.andWhere((either) => {
            void either
              .where('register_entries.confidential', false)
              .orWhereIn('register_entries.business_id', openRooms);
          });
          if (query.businessId !== undefined) {
            void q.where('register_entries.business_id', query.businessId);
          }
          void q.andWhere((any) => {
            void any
              .whereILike('register_entries.party', like)
              .orWhereILike('register_entries.subject', like)
              .orWhereILike('register_entries.number', like)
              .orWhereILike('register_entries.their_ref', like);
          });
        });
      const inRegister = await pageOf<
        RegisterRow & { business_code: string; business_name: string }
      >(
        lines,
        { page: 1, pageSize: 5 },
        [
          { column: 'register_entries.entered_at', order: 'desc' },
          { column: 'register_entries.id', order: 'asc' },
        ],
        [
          'register_entries.*',
          'businesses.code as business_code',
          'businesses.name as business_name',
        ],
      );

      // Matching emails the caller may read (hiding Personal, hidden emails, and Chairman-only mail unless trusted).
      const mailQuery = visibleMail(
        mailMessages(tx).where('campus_id', user.campusId).whereNull('hidden_at'),
        await mailReaderOf(tx, user, access),
      ).whereIn(
        'id',
        // Each way of matching asked of its own index, as for papers (Batch 37).
        exact
          ? office('mail_messages')
              .select('id')
              .whereRaw(`${hasWords} and tsv @@ ${inOrder}`, [query.q, query.q])
              .modify((m) => void (letterForLetter && m.whereILike('body_text', like)))
              .union(
                office('mail_messages')
                  .select('id')
                  .where('campus_id', user.campusId)
                  .where((m) => void m.whereILike('subject', like).orWhereILike('sender', like)),
              )
          : matchingMail(tx, query.q, user.campusId),
      );
      const mailPage = query.mailPage ?? 1;
      const inMail = await pageOf<MailMessageRow>(
        mailQuery,
        { page: mailPage, pageSize: MAIL_PAGE },
        [
          { column: 'sent_at', order: 'desc' },
          { column: 'id', order: 'asc' },
        ],
      );

      return {
        status: 200,
        body: {
          q: query.q,
          page: query.page,
          pageSize: query.pageSize,
          total,
          rows: rows.map((row) => ({
            id: row.id,
            title: row.title,
            ext: row.ext,
            docTypeLabel: DOC_TYPES[row.doc_type] ?? row.doc_type,
            room: row.room,
            status: row.status,
            currentRevision: row.current_revision,
            party: row.party,
            refNo: row.ref_no,
            business: { id: row.business_id, code: row.business_code, name: row.business_name },
            matter: { id: row.matter_id, title: row.matter_title },
            // Where the words were found inside the file, with the matching words marked. Nothing when
            // the paper was found by its title or its tags.
            snippet: row.snippet,
            // False while the server has not read the file's words yet: found by its name, its tags or
            // Microsoft's own search (Batch 37).
            wordsRead: row.text_state !== null,
            updatedAt: row.updated_at.toISOString(),
            // What the paper says, in a few sentences: the AI's summary of its newest version, or the typed one.
            summary:
              newestSummaries.find((each) => each.document_id === row.id)?.summary ?? row.summary,
            // Every version whose words matched, newest first, each with who saved it, as which role.
            versions: versionHits
              .filter((hit) => hit.document_id === row.id)
              .map((hit) => ({
                n: hit.n,
                savedAt: hit.saved_at.toISOString(),
                by: hit.saved_by_name,
                role:
                  hit.saved_role === null
                    ? null
                    : (OFFICE_CATALOGUE.labelOf(hit.saved_role) ?? hit.saved_role),
                summary: hit.summary,
                snippet: hit.snippet,
              })),
          })),
          register: { total: inRegister.total, rows: inRegister.rows.map(showEntry) },
          mail: {
            total: inMail.total,
            page: mailPage,
            pageSize: MAIL_PAGE,
            rows: inMail.rows.map(showMail),
          },
        },
      };
    },
  }),
];
