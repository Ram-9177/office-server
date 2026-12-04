import { z } from 'zod';
import { input, paged } from '../http/input';
import { route, type RouteDefinition } from '../http/route';
import {
  businesses,
  officeAsAWhole,
  placeOfBusiness,
  tidy,
  type BusinessRow,
} from '../services/businesses';
import { mailMessages, showMail, type MailMessageRow } from '../mail';
import { DOC_TYPES } from '../services/kinds';
import { pageOf, withinReach } from '../services/reach';
import { registerEntries, showEntry, type RegisterRow } from '../services/registers';
import { documents, type DocumentRow } from '../services/documents';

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

/** Marks around the words that matched, in a snippet. The screen turns them into emphasis. */
export const MARK = { start: '⟦', stop: '⟧' } as const;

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
      }),
    },
    async work({ tx, user, query, access }) {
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
      const tags = `to_tsvector('english', documents.title || ' ' || coalesce(documents.party, '') || ' ' || coalesce(documents.ref_no, '') || ' ' || coalesce(documents.summary, ''))`;

      const papers = documents(tx)
        .join('businesses', 'businesses.id', 'documents.business_id')
        .join('matters', 'matters.id', 'documents.matter_id')
        .leftJoin('document_texts', 'document_texts.document_id', 'documents.id')
        .where('documents.campus_id', user.campusId)
        .whereNull('documents.removed_at')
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
          void q.andWhere((any) => {
            void any
              // Asked of the words index first, so that only matching papers are read.
              .whereIn(
                'documents.id',
                tx
                  .withSchema('office')
                  .from('document_texts')
                  .select('document_id')
                  .whereRaw(`tsv @@ ${asked}`, [query.q]),
              )
              .orWhereRaw(`${tags} @@ ${asked}`, [query.q])
              .orWhereILike('documents.title', like)
              .orWhereILike('documents.ref_no', like);
          });
        });
      // A match in the title or the tags comes before a match in the words of the file.
      const rank = tx.raw(
        `(case when documents.title ilike ? then 2 else 0 end
          + ts_rank(${tags}, ${asked}) * 2
          + coalesce(ts_rank(document_texts.tsv, ${asked}), 0)) as rank`,
        [like, query.q, query.q],
      );
      const snippet = tx.raw(
        `case when document_texts.tsv @@ ${asked}
           then ts_headline('english', left(document_texts.body, 400000), ${asked},
             'MaxWords=28, MinWords=12, MaxFragments=1, StartSel=${MARK.start}, StopSel=${MARK.stop}')
         end as snippet`,
        [query.q, query.q],
      );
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
          'documents.*',
          'businesses.code as business_code',
          'businesses.name as business_name',
          'matters.title as matter_title',
          'document_texts.state as text_state',
          rank,
          snippet,
          tx.raw('count(*) over () as full_count'),
        );
      // A page past the last one holds no row to read the count from: count then, once.
      const total =
        rows[0] !== undefined
          ? Number(rows[0].full_count)
          : query.page === 1
            ? 0
            : (await pageOf<Found>(papers, { page: 1, pageSize: 1 }, ['documents.id'])).total;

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
      const seesChairmanMail = access.may('office.mail.chairman', officeAsAWhole(user.campusId));
      const mailQuery = mailMessages(tx)
        .where('campus_id', user.campusId)
        .whereNull('hidden_at')
        .andWhere((vis) => {
          void vis.where('visibility', 'office');
          if (seesChairmanMail) void vis.orWhere('visibility', 'chairman');
          void vis.orWhereRaw('owner_ids @> ?::jsonb', [JSON.stringify([user.userId])]);
        })
        .andWhere((any) => {
          void any
            .whereRaw(`tsv @@ ${asked}`, [query.q])
            .orWhereILike('subject', like)
            .orWhereILike('sender', like);
        });
      const inMail = await pageOf<MailMessageRow>(mailQuery, { page: 1, pageSize: 5 }, [
        { column: 'sent_at', order: 'desc' },
        { column: 'id', order: 'asc' },
      ]);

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
            updatedAt: row.updated_at.toISOString(),
          })),
          register: { total: inRegister.total, rows: inRegister.rows.map(showEntry) },
          mail: { total: inMail.total, rows: inMail.rows.map(showMail) },
        },
      };
    },
  }),
];
