import { z } from 'zod';
import { Refusal } from '../http/errors';
import { input, paged } from '../http/input';
import { route, type RouteDefinition } from '../http/route';
import {
  businesses,
  enterBusiness,
  findBusiness,
  placeOfBusiness,
  tidy,
  type BusinessRow,
} from '../services/businesses';
import { findDocument, maySee, noSuchDocument } from '../services/documents';
import { refuseIfClosed } from '../services/matters';
import { pageOf, withinReach } from '../services/reach';
import {
  addEntry,
  DIRECTIONS,
  MODE_KEYS,
  noSuchEntry,
  registerEntries,
  showEntry,
  type RegisterRow,
} from '../services/registers';
import { indiaDay, labelOf } from '../services/revisions';
import { lockRevision, reason } from './working';

/**
 * The registers (the plan, "Register"): what came in and what went out, each line numbered by the app,
 * and under each final the list of where it went.
 *
 * A line is seen by whoever may see the register in its Business. A line about a paper of the
 * Confidential room is seen only by the people named for that room. A line is never removed: a wrong
 * one is struck, with the reason, and keeps its number.
 */
const words = (most: number, what: string) =>
  z
    .string({ error: `Type ${what} as plain words.` })
    .transform(tidy)
    .pipe(
      z
        .string()
        .min(2, { error: `Type ${what}.` })
        .max(most, { error: `Keep ${what} under ${most} letters.` }),
    );

/** Something that may be left out: not sent, sent empty and sent as nothing all mean "none". */
const maybe = (most: number, what: string) =>
  z
    .string({ error: `Type ${what} as plain words.` })
    .transform(tidy)
    .pipe(z.string().max(most, { error: `Keep ${what} under ${most} letters.` }))
    .nullable()
    .optional()
    .transform((typed) => (typed === undefined || typed === '' ? null : typed));

const day = (what: string) => z.iso.date({ error: `Give ${what} as year-month-day.` });
const mode = z.enum(MODE_KEYS, { error: 'Pick how it travelled from the list.' });

type Joined = RegisterRow & {
  entered_by_name: string | null;
  business_code: string;
  business_name: string;
  document_title: string | null;
  revision_major: number | null;
  revision_minor: number | null;
};
const COLUMNS = [
  'register_entries.*',
  'shadow_users.display_name as entered_by_name',
  'businesses.code as business_code',
  'businesses.name as business_name',
  'documents.title as document_title',
  'revisions.major as revision_major',
  'revisions.minor as revision_minor',
];
const show = (row: Joined) =>
  showEntry({
    ...row,
    revision_label:
      row.revision_major === null || row.revision_minor === null
        ? null
        : labelOf({ major: row.revision_major, minor: row.revision_minor }),
  });

/** A line, locked for this request, with its Business. A line the person may not see is "no such line". */
async function lockEntry(
  tx: Parameters<typeof registerEntries>[0],
  id: string,
  access: Parameters<typeof enterBusiness>[0] & Parameters<typeof maySee>[0],
) {
  const entry = await registerEntries(tx).where('id', id).forUpdate().first<RegisterRow>();
  if (entry === undefined) throw noSuchEntry();
  let business: BusinessRow;
  let place;
  try {
    business = await findBusiness(tx, entry.business_id);
    place = enterBusiness(access, business);
  } catch (err) {
    if (err instanceof Refusal && err.status === 404) throw noSuchEntry();
    throw err;
  }
  if (entry.confidential && !access.may('office.confidential.open', place)) throw noSuchEntry();
  return { entry, business, place };
}

const alreadyStruck = () =>
  new Refusal(409, 'STRUCK', 'This line was struck. A struck line is not changed.');

export const REGISTER_ROUTES: RouteDefinition[] = [
  route({
    method: 'get',
    path: '/register',
    permission: 'office.register.view',
    kind: 'read',
    input: {
      query: paged({
        direction: z.enum(DIRECTIONS, { error: 'Pick inward or outward.' }).optional(),
        year: z
          .string()
          .regex(/^[0-9]{4}-[0-9]{2}$/, { error: 'Give the financial year like 2026-27.' })
          .optional(),
        businessId: input.id('Pick a Business from the list.').optional(),
        documentId: input.id().optional(),
        q: z
          .string()
          .transform(tidy)
          .pipe(z.string().max(80, { error: 'Keep what you look for under 80 letters.' }))
          .optional(),
      }),
    },
    async work({ tx, user, query, access }) {
      const reach = access.reachIn(user.campusId);
      // The Businesses whose Confidential room opens for this person: its lines show only there.
      const within = await withinReach(
        businesses(tx).where('campus_id', user.campusId),
        reach,
        'id',
        'limited',
      ).select<BusinessRow[]>('*');
      const openRooms = within
        .filter((each) => access.may('office.confidential.open', placeOfBusiness(each)))
        .map((each) => each.id);

      const found = registerEntries(tx)
        .join('businesses', 'businesses.id', 'register_entries.business_id')
        .leftJoin('shadow_users', 'shadow_users.id', 'register_entries.entered_by')
        .leftJoin('documents', 'documents.id', 'register_entries.document_id')
        .leftJoin('revisions', 'revisions.id', 'register_entries.revision_id')
        .where('register_entries.campus_id', user.campusId)
        .modify((q) => {
          withinReach(q, reach);
          void q.andWhere((either) => {
            void either
              .where('register_entries.confidential', false)
              .orWhereIn('register_entries.business_id', openRooms);
          });
          if (query.direction !== undefined) {
            void q.where('register_entries.direction', query.direction);
          }
          if (query.year !== undefined) void q.where('register_entries.fin_year', query.year);
          if (query.businessId !== undefined) {
            void q.where('register_entries.business_id', query.businessId);
          }
          if (query.documentId !== undefined) {
            void q.where('register_entries.document_id', query.documentId);
          }
          if (query.q !== undefined && query.q !== '') {
            const like = `%${query.q.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;
            void q.andWhere((any) => {
              void any
                .whereILike('register_entries.party', like)
                .orWhereILike('register_entries.subject', like)
                .orWhereILike('register_entries.number', like)
                .orWhereILike('register_entries.their_ref', like);
            });
          }
        });
      const { total, rows } = await pageOf<Joined>(
        found,
        query,
        [
          { column: 'register_entries.fin_year', order: 'desc' },
          { column: 'register_entries.direction', order: 'asc' },
          { column: 'register_entries.seq', order: 'desc' },
        ],
        COLUMNS,
      );
      return {
        status: 200,
        body: { page: query.page, pageSize: query.pageSize, total, rows: rows.map(show) },
      };
    },
  }),

  route({
    method: 'post',
    path: '/register',
    permission: 'office.register.add',
    kind: 'act',
    input: {
      body: z
        .strictObject({
          direction: z.enum(DIRECTIONS, { error: 'Say whether the paper came in or went out.' }),
          businessId: input.id('Pick the Business from the list.').optional(),
          documentId: input.id('Pick the paper from the list.').optional(),
          entryDate: day('the day the paper came or went'),
          party: words(120, 'who it came from or went to'),
          subject: words(200, 'the subject'),
          mode,
          theirRef: maybe(80, 'their reference number'),
          takenBy: maybe(120, 'who took it'),
          proof: maybe(300, 'the proof'),
          dueDate: day('the day an answer is due').nullable().optional(),
          keptAt: maybe(120, 'where the paper is kept'),
        })
        .refine((sent) => sent.businessId !== undefined || sent.documentId !== undefined, {
          error: 'Pick the Business this line belongs to.',
        }),
    },
    async work({ tx, user, now, body, access, record }) {
      // A line about a paper belongs to the paper's Business, and is as closed as the paper's room.
      const paper =
        body.documentId === undefined ? undefined : await findDocument(tx, body.documentId);
      const business = await findBusiness(tx, paper?.business_id ?? body.businessId ?? '');
      const place = enterBusiness(access, business);
      if (paper !== undefined) {
        if (!maySee(access, paper, business)) throw noSuchDocument();
        if (body.businessId !== undefined && body.businessId !== paper.business_id) {
          throw new Refusal(
            400,
            'OTHER_BUSINESS',
            `This paper is filed under ${business.name}. The line goes in under the same Business.`,
          );
        }
      }
      refuseIfClosed(business);

      const entry = await addEntry(tx, {
        orgId: business.org_id,
        campusId: business.campus_id,
        businessId: business.id,
        direction: body.direction,
        entryDate: body.entryDate,
        party: body.party,
        subject: body.subject,
        mode: body.mode,
        theirRef: body.theirRef,
        takenBy: body.takenBy,
        proof: body.proof,
        dueDate: body.dueDate ?? null,
        keptAt: body.keptAt,
        documentId: paper?.id ?? null,
        revisionId: null,
        confidential: paper?.room === 'confidential',
        by: user.userId,
        at: now,
        today: indiaDay(now),
      });
      await record({
        place,
        recordType: 'register_entry',
        recordId: entry.id,
        change: {
          number: entry.number,
          direction: entry.direction,
          party: entry.party,
          documentId: entry.document_id,
        },
      });
      return { status: 201, body: showEntry(entry) };
    },
  }),

  route({
    method: 'post',
    path: '/revisions/:id/went',
    permission: 'office.submission.record',
    kind: 'act',
    input: {
      params: z.object({ id: input.id() }),
      body: z.strictObject({
        receiver: words(120, 'who received it'),
        sentOn: day('the day it went'),
        mode,
        takenBy: maybe(120, 'who took it'),
        theirRef: maybe(80, 'their inward or tracking number'),
        proof: maybe(300, 'the proof'),
      }),
    },
    async work({ tx, user, now, params, body, access, record }) {
      const { revision, paper, business, place } = await lockRevision(tx, params.id, access);
      if (revision.withdrawn_at !== null) {
        throw new Refusal(
          409,
          'WITHDRAWN',
          'This stamped copy was withdrawn, so it did not go anywhere. Record it under the copy that went.',
        );
      }
      if (body.sentOn < indiaDay(revision.stamped_at)) {
        throw new Refusal(
          400,
          'BEFORE_THE_STAMP',
          `Rev ${labelOf(revision)} was stamped on ${indiaDay(revision.stamped_at)}. It cannot have gone out before that day.`,
        );
      }

      const entry = await addEntry(tx, {
        orgId: paper.org_id,
        campusId: paper.campus_id,
        businessId: business.id,
        direction: 'outward',
        entryDate: body.sentOn,
        party: body.receiver,
        subject: paper.title,
        mode: body.mode,
        theirRef: body.theirRef,
        takenBy: body.takenBy,
        proof: body.proof,
        dueDate: null,
        keptAt: null,
        documentId: paper.id,
        revisionId: revision.id,
        confidential: paper.room === 'confidential',
        by: user.userId,
        at: now,
        today: indiaDay(now),
      });
      await record({
        place,
        recordType: 'document',
        recordId: paper.id,
        change: {
          went: entry.number,
          revisionId: revision.id,
          label: labelOf(revision),
          receiver: entry.party,
          sentOn: body.sentOn,
          mode: entry.mode,
        },
      });
      return { status: 201, body: showEntry({ ...entry, revision_label: labelOf(revision) }) };
    },
  }),

  route({
    method: 'patch',
    path: '/register/:id',
    permission: 'office.register.add',
    kind: 'act',
    input: {
      params: z.object({ id: input.id() }),
      // What is learnt after the line was written. Only what is sent is changed.
      body: z
        .strictObject({
          theirRef: z.string().transform(tidy).pipe(z.string().max(80)).nullable().optional(),
          proof: z.string().transform(tidy).pipe(z.string().max(300)).nullable().optional(),
          dueDate: day('the day an answer is due').nullable().optional(),
          keptAt: z.string().transform(tidy).pipe(z.string().max(120)).nullable().optional(),
        })
        .refine((sent) => Object.values(sent).some((each) => each !== undefined), {
          error: 'Say what to add to the line.',
        }),
    },
    async work({ tx, params, body, access, record, unchanged }) {
      const { entry, place } = await lockEntry(tx, params.id, access);
      if (entry.struck_at !== null) throw alreadyStruck();

      const before: Record<string, unknown> = {};
      const after: Record<string, unknown> = {};
      const columns: Record<string, unknown> = {};
      const set = (key: string, column: string, sent: string | null | undefined, was: unknown) => {
        if (sent === undefined) return;
        const value = sent === '' ? null : sent;
        if (value === was) return;
        before[key] = was;
        after[key] = value;
        columns[column] = value;
      };
      const shown = showEntry(entry);
      set('theirRef', 'their_ref', body.theirRef, entry.their_ref);
      set('proof', 'proof', body.proof, entry.proof);
      set('dueDate', 'due_date', body.dueDate, shown.dueDate);
      set('keptAt', 'kept_at', body.keptAt, entry.kept_at);
      if (Object.keys(after).length === 0) {
        unchanged();
        return { status: 200, body: shown };
      }
      const [updated] = await registerEntries(tx)
        .where('id', entry.id)
        .update({ ...columns, updated_at: tx.fn.now() })
        .returning<RegisterRow[]>('*');
      if (updated === undefined) throw noSuchEntry();
      await record({
        place,
        recordType: 'register_entry',
        recordId: entry.id,
        change: { number: entry.number, before, after },
      });
      return { status: 200, body: showEntry(updated) };
    },
  }),

  route({
    method: 'post',
    path: '/register/:id/strike',
    permission: 'office.register.add',
    kind: 'act',
    input: {
      params: z.object({ id: input.id() }),
      body: z.strictObject({
        reason: reason('Say in a few words why this line is struck.'),
      }),
    },
    async work({ tx, user, now, params, body, access, record, unchanged }) {
      const { entry, place } = await lockEntry(tx, params.id, access);
      if (entry.entered_by !== user.userId && !access.may('office.register.strike', place)) {
        throw new Refusal(
          403,
          'NOT_YOURS',
          'You did not write this line. The person who did or the records owner can strike it.',
        );
      }
      if (entry.struck_at !== null) {
        unchanged();
        return { status: 200, body: showEntry(entry) };
      }
      const [struck] = await registerEntries(tx)
        .where('id', entry.id)
        .whereNull('struck_at')
        .update({
          struck_at: now,
          struck_by: user.userId,
          struck_reason: body.reason,
          updated_at: tx.fn.now(),
        })
        .returning<RegisterRow[]>('*');
      if (struck === undefined) throw noSuchEntry();
      await record({
        place,
        recordType: 'register_entry',
        recordId: entry.id,
        change: {
          number: entry.number,
          before: { struck: false },
          after: { struck: true, reason: body.reason },
        },
      });
      return { status: 200, body: showEntry(struck) };
    },
  }),
];
