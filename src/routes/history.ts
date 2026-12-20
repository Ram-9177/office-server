import { z } from 'zod';
import { OFFICE_CATALOGUE } from '../access';
import { input, paged } from '../http/input';
import { route, type RouteDefinition } from '../http/route';
import {
  businesses,
  officeAsAWhole,
  placeOfBusiness,
  type BusinessRow,
} from '../services/businesses';
import { pageOf, withinReach } from '../services/reach';

/**
 * The record of every act (law 9): who, the role used, when, what was done, on which record, and what
 * changed. It only grows. Whoever reads it sees the acts on the office as a whole, and the acts inside
 * the Businesses within their reach: what happened inside a limited Business shows only to those named.
 * The acts on a Confidential paper (its filing, its versions and stamps, the Inbox drop it came from, a
 * confidential register line) show only to those who may open that room (UAT, 20 Dec 2026: History
 * showed such a paper's title to the whole office).
 */
interface HistoryRow {
  id: string;
  seq: string;
  at: Date;
  actor_id: string;
  actor_name: string | null;
  role: string;
  act: string;
  record_type: string;
  record_id: string;
  business_id: string | null;
  business_code: string | null;
  change: Record<string, unknown>;
}

export const HISTORY_ROUTES: RouteDefinition[] = [
  route({
    method: 'get',
    path: '/history',
    permission: 'office.history.view',
    kind: 'read',
    input: {
      query: paged({
        recordId: input.id().optional(),
        actorId: input.id('Pick a person from the list.').optional(),
        recordType: z
          .string()
          .regex(/^[a-z][a-z0-9_]*$/, { error: 'Pick a kind of record from the list.' })
          .optional(),
      }),
    },
    async work({ tx, user, query, access }) {
      access.requireAt(officeAsAWhole(user.campusId));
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
      // Knex reads an empty list as "nothing matches": a made-up id keeps the SQL plain.
      const opened = openRooms.length > 0 ? openRooms : ['00000000-0000-0000-0000-000000000000'];

      const found = tx
        .withSchema('office')
        .table('history')
        .leftJoin('shadow_users', 'shadow_users.id', 'history.actor_id')
        .leftJoin('businesses', 'businesses.id', 'history.business_id')
        .where('history.campus_id', user.campusId)
        .andWhere((either) => {
          void either.whereNull('history.business_id').orWhere((inside) => {
            withinReach(inside, reach);
          });
        })
        .andWhere((shown) => {
          void shown.whereIn('history.business_id', opened).orWhere((closedRoom) => {
            void closedRoom
              .whereRaw(
                "coalesce(history.change -> 'after' ->> 'room', '') <> 'confidential' and coalesce(history.change -> 'before' ->> 'room', '') <> 'confidential' and coalesce(history.change ->> 'room', '') <> 'confidential'",
              )
              .whereNotExists((paper) => {
                void paper
                  .select(tx.raw('1'))
                  .from('office.documents as cd')
                  .whereRaw('cd.id = history.record_id')
                  .where('cd.room', 'confidential')
                  .whereNotIn('cd.business_id', opened);
              })
              .whereNotExists((drop) => {
                void drop
                  .select(tx.raw('1'))
                  .from('office.arrivals as ca')
                  .join('office.documents as cad', 'cad.id', 'ca.document_id')
                  .whereRaw('ca.id = history.record_id')
                  .where('cad.room', 'confidential')
                  .whereNotIn('cad.business_id', opened);
              })
              .whereNotExists((line) => {
                void line
                  .select(tx.raw('1'))
                  .from('office.register_entries as cr')
                  .whereRaw('cr.id = history.record_id')
                  .where('cr.confidential', true)
                  .whereNotIn('cr.business_id', opened);
              });
          });
        })
        .modify((q) => {
          if (query.recordId !== undefined) void q.where('history.record_id', query.recordId);
          if (query.actorId !== undefined) void q.where('history.actor_id', query.actorId);
          if (query.recordType !== undefined) void q.where('history.record_type', query.recordType);
        });
      const { total, rows } = await pageOf<HistoryRow>(
        found,
        query,
        [{ column: 'history.seq', order: 'desc' }],
        [
          'history.id',
          'history.seq',
          'history.at',
          'history.actor_id',
          'shadow_users.display_name as actor_name',
          'history.role',
          'history.act',
          'history.record_type',
          'history.record_id',
          'history.business_id',
          'businesses.code as business_code',
          'history.change',
        ],
      );

      return {
        status: 200,
        body: {
          page: query.page,
          pageSize: query.pageSize,
          total,
          rows: rows.map((row) => ({
            id: row.id,
            at: row.at.toISOString(),
            actor: { id: row.actor_id, name: row.actor_name },
            role: OFFICE_CATALOGUE.labelOf(row.role) ?? row.role,
            act: row.act,
            recordType: row.record_type,
            recordId: row.record_id,
            business:
              row.business_id === null ? null : { id: row.business_id, code: row.business_code },
            change: row.change,
          })),
        },
      };
    },
  }),
];
