import { z } from 'zod';
import { input, paged } from '../http/input';
import { route, type RouteDefinition } from '../http/route';
import {
  BUSINESS_KINDS,
  businesses,
  changeBusiness,
  createBusiness,
  findBusiness,
  officeAsAWhole,
  placeOfBusiness,
  setBusinessState,
  showBusiness,
  tidy,
  type BusinessRow,
} from '../services/businesses';
import { pageOf, withinReach } from '../services/reach';

/**
 * Businesses: the first of the two levels every paper is filed under (the plan, "Businesses and Matters").
 *
 * Creating one is a controlled step, so the list stays short: only the keepers of the list (the records
 * owner and the admin) create, rename, limit, close and reopen. They do it for the office as a whole,
 * so they see every Business's name, the limited ones too; what is filed under a limited Business
 * still opens only for the people named.
 */
const name = z
  .string({ error: 'Give the Business a name.' })
  .transform(tidy)
  .pipe(
    z
      .string()
      .min(1, { error: 'Give the Business a name.' })
      .max(120, { error: 'Keep the name of the Business under 120 letters.' }),
  );
const code = z
  .string({ error: 'The short code needs 2 to 6 letters or digits.' })
  .transform((typed) => typed.trim().toUpperCase())
  .pipe(
    z
      .string()
      .regex(/^[A-Z0-9]{2,6}$/, { error: 'The short code needs 2 to 6 letters or digits.' }),
  );
const kind = z.enum(BUSINESS_KINDS, { error: 'Pick what kind of Business it is from the list.' });
const reason = (what: string) =>
  z
    .string({ error: `Say in a few words why ${what}.` })
    .transform(tidy)
    .pipe(
      z
        .string()
        .min(3, { error: `Say in a few words why ${what}.` })
        .max(300, { error: 'Keep the reason under 300 letters.' }),
    );
const yesOrNo = (sentence: string) => z.boolean({ error: sentence });

export const BUSINESS_ROUTES: RouteDefinition[] = [
  route({
    method: 'get',
    path: '/businesses',
    permission: 'office.business.view',
    kind: 'read',
    input: {
      query: paged({
        state: z
          .enum(['open', 'closed', 'all'], { error: 'Pick open, closed or all.' })
          .default('open'),
      }),
    },
    async work({ tx, user, query, access }) {
      const reach = access.reachIn(user.campusId);
      // The keepers of the list see every name. Everyone else sees only the Businesses within reach.
      const keeper = access.may('office.business.manage', officeAsAWhole(user.campusId));
      const visible = businesses(tx)
        .where('campus_id', user.campusId)
        .modify((q) => {
          if (!keeper) withinReach(q, reach, 'id', 'limited');
          if (query.state !== 'all') void q.where('state', query.state);
        });
      const { total, rows } = await pageOf<BusinessRow>(visible, query, ['name', 'id']);

      return {
        status: 200,
        body: {
          page: query.page,
          pageSize: query.pageSize,
          total,
          rows: rows.map((row) =>
            showBusiness(row, access.may('office.business.view', placeOfBusiness(row))),
          ),
        },
      };
    },
  }),

  route({
    method: 'post',
    path: '/businesses',
    permission: 'office.business.manage',
    kind: 'act',
    input: {
      body: z.strictObject({
        code,
        name,
        kind,
        limited: yesOrNo(
          'Say whether the Business is open to the whole office or limited.',
        ).default(false),
      }),
    },
    async work({ tx, user, body, access, record }) {
      const office = officeAsAWhole(user.campusId);
      access.requireAt(office);

      const { business, generalMatterId } = await createBusiness(tx, {
        orgId: user.orgId,
        campusId: user.campusId,
        code: body.code,
        name: body.name,
        kind: body.kind,
        limited: body.limited,
        by: user.userId,
      });
      await record({
        place: office,
        recordType: 'business',
        recordId: business.id,
        change: {
          after: {
            code: business.code,
            name: business.name,
            kind: business.kind,
            limited: business.limited,
            state: business.state,
          },
          firstMatter: generalMatterId,
        },
      });

      return {
        status: 201,
        body: {
          ...showBusiness(business, access.may('office.business.view', placeOfBusiness(business))),
          generalMatterId,
        },
      };
    },
  }),

  route({
    method: 'patch',
    path: '/businesses/:id',
    permission: 'office.business.manage',
    kind: 'act',
    input: {
      params: z.object({ id: input.id() }),
      // The short code is not among these: it never changes.
      body: z
        .strictObject({
          name: name.optional(),
          kind: kind.optional(),
          limited: yesOrNo(
            'Say whether the Business is open to the whole office or limited.',
          ).optional(),
        })
        .refine((sent) => Object.keys(sent).length > 0, { error: 'Say what to change.' }),
    },
    async work({ tx, user, params, body, access, record, unchanged }) {
      const office = officeAsAWhole(user.campusId);
      access.requireAt(office);
      const found = await findBusiness(tx, params.id);

      const mayEnter = (row: BusinessRow) =>
        access.may('office.business.view', placeOfBusiness(row));

      const done = await changeBusiness(tx, found, body);
      if (done === 'unchanged') {
        unchanged();
        return { status: 200, body: showBusiness(found, mayEnter(found)) };
      }
      await record({
        place: office,
        recordType: 'business',
        recordId: found.id,
        change: { before: done.before, after: done.after },
      });
      return { status: 200, body: showBusiness(done.row, mayEnter(done.row)) };
    },
  }),

  route({
    method: 'post',
    path: '/businesses/:id/close',
    permission: 'office.business.manage',
    kind: 'act',
    input: {
      params: z.object({ id: input.id() }),
      body: z.strictObject({ reason: reason('the Business is being closed') }),
    },
    async work({ tx, user, now, params, body, access, record, unchanged }) {
      const office = officeAsAWhole(user.campusId);
      access.requireAt(office);
      const found = await findBusiness(tx, params.id);

      const closed = await setBusinessState(tx, found, {
        state: 'closed',
        reason: body.reason,
        at: now,
      });
      if (closed === undefined) {
        // It was closed already: the answer is the same, and nothing new is written.
        unchanged();
        const asItIs = await findBusiness(tx, params.id);
        return {
          status: 200,
          body: showBusiness(asItIs, access.may('office.business.view', placeOfBusiness(asItIs))),
        };
      }
      await record({
        place: office,
        recordType: 'business',
        recordId: closed.id,
        change: { before: { state: 'open' }, after: { state: 'closed', reason: body.reason } },
      });
      return {
        status: 200,
        body: showBusiness(closed, access.may('office.business.view', placeOfBusiness(closed))),
      };
    },
  }),

  route({
    method: 'post',
    path: '/businesses/:id/reopen',
    permission: 'office.business.manage',
    kind: 'act',
    input: { params: z.object({ id: input.id() }) },
    async work({ tx, user, params, access, record, unchanged }) {
      const office = officeAsAWhole(user.campusId);
      access.requireAt(office);
      const found = await findBusiness(tx, params.id);

      const opened = await setBusinessState(tx, found, { state: 'open' });
      if (opened === undefined) {
        unchanged();
        const asItIs = await findBusiness(tx, params.id);
        return {
          status: 200,
          body: showBusiness(asItIs, access.may('office.business.view', placeOfBusiness(asItIs))),
        };
      }
      await record({
        place: office,
        recordType: 'business',
        recordId: opened.id,
        change: {
          before: { state: 'closed', reason: found.closed_reason },
          after: { state: 'open' },
        },
      });
      return {
        status: 200,
        body: showBusiness(opened, access.may('office.business.view', placeOfBusiness(opened))),
      };
    },
  }),
];
