import { z } from 'zod';
import { Refusal } from '../http/errors';
import { input, paged } from '../http/input';
import { route, type RouteDefinition } from '../http/route';
import {
  businesses,
  enterBusiness,
  findBusiness,
  officeAsAWhole,
  placeOfBusiness,
  tidy,
  type BusinessRow,
} from '../services/businesses';
import {
  documents,
  maySee,
  noSuchDocument,
  showDocument,
  type DocumentRow,
} from '../services/documents';
import { lookInLegacy } from '../services/legacy';
import { pageOf, withinReach } from '../services/reach';
import { revisions } from '../services/revisions';
import { readStaleTexts } from '../services/texts';

/**
 * Old files and twins (the plan, "Old files move in three passes" and "Merge twins").
 *
 * The records owner looks in the Legacy room: each old file becomes a read-only paper under its
 * Business's "Old files" Matter, and its words are read for search. Each is then filed properly with
 * the file card's refile (one by one, or many at once from the screen).
 * Twins are papers with exactly the same content (the same fingerprint). The records owner keeps one
 * and puts the others aside. Only an old file or an unstamped draft is ever put aside: a record or a
 * paper with stamped copies never is.
 */
export const LEGACY_ROUTES: RouteDefinition[] = [
  route({
    method: 'get',
    path: '/legacy',
    permission: 'office.legacy.manage',
    kind: 'read',
    input: {
      query: paged({
        q: z
          .string()
          .transform(tidy)
          .pipe(z.string().max(80, { error: 'Keep what you look for under 80 letters.' }))
          .optional(),
      }),
    },
    async work({ tx, user, query, access }) {
      const reach = access.reachIn(user.campusId);
      const found = documents(tx)
        .join('businesses', 'businesses.id', 'documents.business_id')
        .where({ 'documents.campus_id': user.campusId, 'documents.room': 'legacy' })
        .whereNull('documents.removed_at')
        .modify((q) => {
          withinReach(q, reach);
          if (query.q !== undefined && query.q !== '') {
            void q.whereILike(
              'documents.title',
              `%${query.q.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`,
            );
          }
        });
      const { total, rows } = await pageOf<DocumentRow & { business_code: string }>(
        found,
        query,
        [
          { column: 'documents.title', order: 'asc' },
          { column: 'documents.id', order: 'asc' },
        ],
        ['documents.*', 'businesses.code as business_code'],
      );
      return {
        status: 200,
        body: {
          page: query.page,
          pageSize: query.pageSize,
          total,
          rows: rows.map((row) => ({ ...showDocument(row), businessCode: row.business_code })),
        },
      };
    },
  }),

  route({
    method: 'post',
    path: '/legacy/look',
    permission: 'office.legacy.manage',
    kind: 'act',
    input: {
      body: z.strictObject({
        businessId: input.id('Pick the Business for old files whose folder names no Business.'),
      }),
    },
    async work({ tx, user, now, body, access, record, unchanged, vault }) {
      const place = officeAsAWhole(user.campusId);
      access.requireAt(place);
      if (vault === undefined) {
        throw new Refusal(
          503,
          'VAULT_AWAY',
          'The file store cannot be reached. Try again in a moment.',
        );
      }
      const fallback = await findBusiness(tx, body.businessId);
      enterBusiness(access, fallback);
      const reach = access.reachIn(user.campusId);
      const within = await withinReach(
        businesses(tx).where('campus_id', user.campusId),
        reach,
        'id',
        'limited',
      ).select<BusinessRow[]>('*');
      const byCode = new Map(within.map((each) => [each.code.toUpperCase(), each]));
      const seen = await lookInLegacy(
        tx,
        vault,
        { orgId: user.orgId, campusId: user.campusId },
        now,
        user.userId,
        fallback,
        byCode,
      );
      const read = await readStaleTexts(tx, vault, user.campusId, now);
      if (seen.listed === 0) {
        unchanged();
      } else {
        await record({
          place,
          recordType: 'legacy',
          recordId: fallback.id,
          change: { listed: seen.listed, skipped: seen.skipped },
        });
      }
      return { status: 200, body: { ...seen, read } };
    },
  }),

  route({
    method: 'get',
    path: '/twins',
    permission: 'office.legacy.manage',
    kind: 'read',
    input: { query: paged({}) },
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
      const seen = documents(tx)
        .join('businesses', 'businesses.id', 'documents.business_id')
        .where('documents.campus_id', user.campusId)
        .whereNull('documents.removed_at')
        .modify((q) => {
          withinReach(q, reach);
          void q.andWhere((either) => {
            void either
              .whereNot('documents.room', 'confidential')
              .orWhereIn('documents.business_id', openRooms);
          });
        });
      // Fingerprints held by more than one paper the person may see.
      const groups = seen
        .clone()
        .groupBy('documents.fingerprint')
        .havingRaw('count(*) > 1')
        .select('documents.fingerprint');
      const total = Number(
        (await tx.from(groups.as('g')).count<{ n: string }[]>({ n: '*' }))[0]?.n ?? 0,
      );
      const listed = await groups
        .clone()
        .orderBy('documents.fingerprint')
        .limit(query.pageSize)
        .offset((query.page - 1) * query.pageSize)
        .then((rows: { fingerprint: string }[]) => rows);
      const prints: string[] = listed.map((row) => row.fingerprint);
      const papers =
        prints.length === 0
          ? []
          : await seen
              .clone()
              .join('matters', 'matters.id', 'documents.matter_id')
              .whereIn('documents.fingerprint', prints)
              .orderBy([{ column: 'documents.fingerprint' }, { column: 'documents.created_at' }])
              .select<(DocumentRow & { business_code: string; matter_title: string })[]>(
                'documents.*',
                'businesses.code as business_code',
                'matters.title as matter_title',
              );
      return {
        status: 200,
        body: {
          page: query.page,
          pageSize: query.pageSize,
          total,
          rows: prints.map((print) => ({
            fingerprint: print,
            papers: papers
              .filter((each) => each.fingerprint === print)
              .map((each) => ({
                ...showDocument(each),
                businessCode: each.business_code,
                matterTitle: each.matter_title,
                // Only an old file or an unstamped draft may be put aside.
                mayPutAside:
                  each.room === 'legacy' ||
                  (each.status === 'draft' && each.current_revision === null),
              })),
          })),
        },
      };
    },
  }),

  route({
    method: 'post',
    path: '/twins/merge',
    permission: 'office.legacy.manage',
    kind: 'act',
    input: {
      body: z.strictObject({
        keepId: input.id('Pick the paper to keep.'),
        asideIds: z
          .array(input.id())
          .min(1, { error: 'Pick at least one twin to put aside.' })
          .max(50, { error: 'Put aside at most 50 twins at once.' }),
      }),
    },
    async work({ tx, user, now, body, access, record }) {
      if (body.asideIds.includes(body.keepId)) {
        throw new Refusal(400, 'KEEP_IS_ASIDE', 'The paper you keep cannot also be put aside.');
      }
      const seenAs = async (id: string) => {
        const paper = await documents(tx)
          .where('id', id)
          .whereNull('removed_at')
          .forUpdate()
          .first<DocumentRow | undefined>();
        if (paper === undefined) throw noSuchDocument();
        const business = await findBusiness(tx, paper.business_id);
        const place = enterBusiness(access, business);
        if (!maySee(access, paper, business)) throw noSuchDocument();
        return { paper, place };
      };
      const kept = await seenAs(body.keepId);
      const aside: DocumentRow[] = [];
      for (const id of [...new Set(body.asideIds)]) {
        const { paper, place } = await seenAs(id);
        access.requireAt(place);
        if (paper.fingerprint !== kept.paper.fingerprint) {
          throw new Refusal(
            409,
            'NOT_A_TWIN',
            `"${paper.title}" is not the same file as "${kept.paper.title}". Only exact twins are merged.`,
          );
        }
        const stamped = await revisions(tx)
          .where('document_id', paper.id)
          .first<{ id: string } | undefined>('id');
        if (!(paper.room === 'legacy' || (paper.status === 'draft' && stamped === undefined))) {
          throw new Refusal(
            409,
            'KEEPS_ITS_PLACE',
            `"${paper.title}" is a record or has stamped copies, so it is never put aside. Keep it instead.`,
          );
        }
        aside.push(paper);
      }
      for (const paper of aside) {
        await documents(tx)
          .where('id', paper.id)
          .update({ removed_at: now, removed_by: user.userId, updated_at: tx.fn.now() });
        await record({
          place: kept.place,
          recordType: 'document',
          recordId: paper.id,
          change: { putAsideAsTwinOf: kept.paper.id, title: paper.title },
        });
      }
      return {
        status: 200,
        body: { kept: showDocument(kept.paper), putAside: aside.map((each) => each.id) },
      };
    },
  }),
];
