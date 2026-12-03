import type { Knex } from 'knex';
import { z } from 'zod';
import { defineCatalogue, refuseOwnWork } from '../../src/access';
import { Refusal } from '../../src/http/errors';
import { input, paged } from '../../src/http/input';
import { route, type RouteDefinition } from '../../src/http/route';
import { changeSetting, defineSettings, readSetting } from '../../src/services/settings';

/**
 * A made-up feature, "requests", that exists only in the tests (the plan's "dummy feature").
 *
 * It is built the way every real feature will be: a table with a office on each row, a few permissions
 * and roles, one setting, and routes that are plain definitions mounted by the real app. It has the
 * four things step 0.5 must prove: a list, a record opened by its id, an act, and an act on someone
 * else's act (approve).
 */
export const CATALOGUE = defineCatalogue({
  permissions: {
    'office.request.view': 'See requests',
    'office.request.raise': 'Raise a request',
    'office.request.approve': 'Approve a request',
    'office.request.cost': 'See what a request costs',
    'office.request.limit': 'Set the largest quantity a request may hold',
    'office.gate.open': 'Open the gate',
  },
  roles: {
    manager: {
      label: 'Manager',
      permissions: [
        'office.request.view',
        'office.request.raise',
        'office.request.approve',
        'office.request.cost',
        'office.request.limit',
      ],
    },
    cook: { label: 'Cook', permissions: ['office.request.view', 'office.request.raise'] },
    approver: {
      label: 'Approver',
      permissions: ['office.request.view', 'office.request.approve'],
    },
    guard: { label: 'Guard', permissions: ['office.gate.open'] },
  },
});

export const SETTINGS = defineSettings({
  'request.max_quantity': {
    label: 'The largest quantity one request may hold',
    value: z.number().positive(),
  },
});

/** The table of the feature, made and protected the way a migration will make one. A reset removes it. */
export async function makeRequestsTable(admin: Knex): Promise<void> {
  await admin.raw(`
    create table office.test_requests (
      id uuid primary key default gen_random_uuid(),
      org_id uuid not null,
      campus_id uuid not null,
      business_id uuid not null,
      quantity numeric(12,3) not null check (quantity > 0),
      cost numeric(12,2) not null,
      status text not null default 'RAISED' check (status in ('RAISED', 'APPROVED')),
      raised_by uuid not null,
      approved_by uuid,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      foreign key (campus_id, org_id) references office.shadow_campuses (id, org_id)
    )`);
  await admin.raw(`select office.protect_table('office.test_requests')`);
  await admin.raw('grant select, insert, update on office.test_requests to office_app');
}

interface RequestRow {
  id: string;
  campus_id: string;
  business_id: string;
  quantity: string;
  cost: string;
  status: 'RAISED' | 'APPROVED';
  raised_by: string;
  approved_by: string | null;
}

const requests = (tx: Knex.Transaction) => tx.withSchema('office').table('test_requests');
const placeOf = (row: RequestRow) => ({ campusId: row.campus_id, businessId: row.business_id });
const noSuchRequest = () => new Refusal(404, 'NOT_FOUND', 'There is no such request.');

const quantity = z
  .number({ error: 'Enter the quantity as a number.' })
  .gt(0, { error: 'The quantity must be more than zero.' })
  .multipleOf(0.001, { error: 'Give the quantity to at most three decimal places.' });

export const ROUTES: RouteDefinition[] = [
  route({
    method: 'get',
    path: '/requests',
    permission: 'office.request.view',
    kind: 'read',
    input: {
      query: paged({
        businessId: input.id('Pick a office from the list.').optional(),
        status: z
          .enum(['RAISED', 'APPROVED'], { error: 'Pick a status from the list.' })
          .optional(),
      }),
    },
    async work({ tx, user, query, access }) {
      // Only the businesses the person may see requests in. Asking for another one is refused.
      const mine = access.businessesIn(user.campusId);
      if (query.businessId !== undefined) {
        access.requireAt({ campusId: user.campusId, businessId: query.businessId });
      }
      const visible = requests(tx)
        .where('campus_id', user.campusId)
        .modify((q) => {
          if (query.businessId !== undefined) void q.where('business_id', query.businessId);
          else if (mine !== 'every') void q.whereIn('business_id', [...mine]);
          if (query.status !== undefined) void q.where('status', query.status);
        });

      const [{ total } = { total: 0 }] = await visible
        .clone()
        .count<{ total: string }[]>({ total: '*' });
      const found = await visible
        .clone()
        .orderBy(['created_at', 'id'])
        .limit(query.pageSize)
        .offset((query.page - 1) * query.pageSize)
        .select<RequestRow[]>('*');

      return {
        status: 200,
        body: {
          page: query.page,
          pageSize: query.pageSize,
          total: Number(total),
          rows: found.map((row) => ({
            id: row.id,
            businessId: row.business_id,
            quantity: row.quantity,
            status: row.status,
            // What a role may not see is absent from the data, not blank.
            ...(access.may('office.request.cost', placeOf(row)) ? { cost: row.cost } : {}),
          })),
        },
      };
    },
  }),

  route({
    method: 'get',
    path: '/requests/:id',
    permission: 'office.request.view',
    kind: 'read',
    input: { params: z.object({ id: input.id() }) },
    async work({ tx, params, access }) {
      const found = await requests(tx).where('id', params.id).first<RequestRow | undefined>();
      if (found === undefined) throw noSuchRequest();
      access.requireAt(placeOf(found));

      return {
        status: 200,
        body: {
          id: found.id,
          businessId: found.business_id,
          quantity: found.quantity,
          status: found.status,
          ...(access.may('office.request.cost', placeOf(found)) ? { cost: found.cost } : {}),
        },
      };
    },
  }),

  route({
    method: 'post',
    path: '/requests',
    permission: 'office.request.raise',
    kind: 'act',
    input: {
      body: z.strictObject({ businessId: input.id('Pick a office from the list.'), quantity }),
    },
    async work({ tx, user, now, body, access, record }) {
      const place = { campusId: user.campusId, businessId: body.businessId };
      access.requireAt(place);

      const most = await readSetting(tx, SETTINGS, 'request.max_quantity', place, now);
      if (most === undefined) {
        throw new Refusal(
          409,
          'SETTING_MISSING',
          'The largest quantity for a request is not set for this office yet. Ask the manager to set it.',
        );
      }
      if (body.quantity > most) {
        throw new Refusal(
          400,
          'INVALID_INPUT',
          `That is more than the ${most} a request may hold in this office. Check the number.`,
        );
      }

      const [made] = await requests(tx)
        .insert({
          org_id: user.orgId,
          campus_id: place.campusId,
          business_id: place.businessId,
          quantity: body.quantity,
          // Worked out by the database, in exact decimals.
          cost: tx.raw('?::numeric(12,3) * 40', [body.quantity]),
          raised_by: user.userId,
        })
        .returning<RequestRow[]>('*');
      if (made === undefined) throw new Error('The request was not written.');
      await record({
        place,
        recordType: 'test_request',
        recordId: made.id,
        change: { after: { status: 'RAISED', quantity: made.quantity } },
      });

      return { status: 201, body: { id: made.id, status: made.status } };
    },
  }),

  route({
    method: 'post',
    path: '/requests/:id/approve',
    permission: 'office.request.approve',
    kind: 'act',
    input: { params: z.object({ id: input.id() }) },
    async work({ tx, user, params, access, record, unchanged }) {
      const found = await requests(tx).where('id', params.id).first<RequestRow | undefined>();
      if (found === undefined) throw noSuchRequest();
      const place = placeOf(found);
      access.requireAt(place);
      refuseOwnWork(
        user.userId,
        found.raised_by,
        'You raised this request yourself. Someone else must approve it.',
      );

      // Two people may press at the same moment: only one update finds the request still RAISED.
      const changed = await requests(tx)
        .where({ id: found.id, status: 'RAISED' })
        .update({ status: 'APPROVED', approved_by: user.userId, updated_at: tx.fn.now() })
        .returning<RequestRow[]>('*');
      const [approved] = changed;
      if (approved === undefined) {
        const now = await requests(tx).where('id', found.id).first<RequestRow | undefined>();
        if (now?.approved_by === user.userId) {
          // The same person pressed twice: it was done once, and the answer is the same.
          unchanged();
          return { status: 200, body: { id: found.id, status: 'APPROVED' } };
        }
        throw new Refusal(409, 'ALREADY_DONE', 'Someone else has already approved this request.');
      }
      await record({
        place,
        recordType: 'test_request',
        recordId: approved.id,
        change: { before: { status: 'RAISED' }, after: { status: 'APPROVED' } },
      });

      return { status: 200, body: { id: approved.id, status: approved.status } };
    },
  }),

  route({
    method: 'put',
    path: '/businesses/:businessId/settings/request.max_quantity',
    permission: 'office.request.limit',
    kind: 'act',
    input: {
      params: z.object({ businessId: input.id() }),
      body: z.strictObject({
        value: z
          .number({ error: 'Enter the largest quantity as a number.' })
          .positive({ error: 'The largest quantity must be more than zero.' }),
        effectiveFrom: z.iso
          .datetime({ offset: true, error: 'Give the moment it starts as a date and a time.' })
          .optional(),
      }),
    },
    async work({ tx, user, now, params, body, access, actingAt, record }) {
      const place = { campusId: user.campusId, businessId: params.businessId };
      access.requireAt(place);

      const change = await changeSetting(tx, SETTINGS, {
        key: 'request.max_quantity',
        place,
        value: body.value,
        effectiveFrom: body.effectiveFrom === undefined ? now : new Date(body.effectiveFrom),
        orgId: user.orgId,
        setBy: user.userId,
        setAt: now,
        as: actingAt(place),
      });
      await record({
        place,
        recordType: 'setting',
        recordId: change.id,
        change: { key: 'request.max_quantity', before: change.before, after: change.after },
      });

      return { status: 200, body: { before: change.before, after: change.after } };
    },
  }),
];
