import { z } from 'zod';
import { input, paged } from '../http/input';
import { route, type RouteDefinition } from '../http/route';
import { enterBusiness, findBusiness, tidy } from '../services/businesses';
import { papersFollow } from '../services/documents';
import {
  changeMatter,
  createMatter,
  findMatter,
  MATTER_KINDS,
  matters,
  mergeMatter,
  setMatterState,
  showMatter,
  type MatterRow,
} from '../services/matters';
import { pageOf } from '../services/reach';

/**
 * Matters: one task, project or deal inside a Business, like one physical office file.
 * Any staff member creates one while filing. Renaming, closing, reopening and merging are the records
 * owner's. A Matter is closed, never deleted; two that turn out to be the same are merged.
 */
const title = z
  .string({ error: 'Give the Matter a title.' })
  .transform(tidy)
  .pipe(
    z
      .string()
      .min(1, { error: 'Give the Matter a title.' })
      .max(120, { error: 'Keep the title of the Matter under 120 letters.' }),
  );
const kind = z.enum(MATTER_KINDS, {
  error:
    'Say whether the Matter is standing (it never ends) or a project (it is closed when the work is done).',
});
const reason = z
  .string({ error: 'Say in a few words why the Matter is being closed.' })
  .transform(tidy)
  .pipe(
    z
      .string()
      .min(3, { error: 'Say in a few words why the Matter is being closed.' })
      .max(300, { error: 'Keep the reason under 300 letters.' }),
  );

export const MATTER_ROUTES: RouteDefinition[] = [
  route({
    method: 'get',
    path: '/businesses/:id/matters',
    permission: 'office.matter.view',
    kind: 'read',
    input: {
      params: z.object({ id: input.id() }),
      query: paged({
        state: z
          .enum(['open', 'closed', 'all'], { error: 'Pick open, closed or all.' })
          .default('open'),
      }),
    },
    async work({ tx, params, query, access }) {
      const business = await findBusiness(tx, params.id);
      enterBusiness(access, business);

      // A merged Matter is in no list: whoever opens it is sent to the Matter it went into.
      const visible = matters(tx)
        .where('business_id', business.id)
        .modify((q) => {
          if (query.state === 'all') void q.whereNot('state', 'merged');
          else void q.where('state', query.state);
        });
      const { total, rows } = await pageOf<MatterRow>(visible, query, ['title', 'id']);

      return {
        status: 200,
        body: {
          page: query.page,
          pageSize: query.pageSize,
          total,
          business: {
            id: business.id,
            code: business.code,
            name: business.name,
            state: business.state,
          },
          rows: rows.map(showMatter),
        },
      };
    },
  }),

  route({
    method: 'post',
    path: '/businesses/:id/matters',
    permission: 'office.matter.create',
    kind: 'act',
    input: {
      params: z.object({ id: input.id() }),
      body: z.strictObject({ title, kind: kind.default('project') }),
    },
    async work({ tx, user, params, body, access, record }) {
      const business = await findBusiness(tx, params.id);
      const place = enterBusiness(access, business);

      const made = await createMatter(tx, business, {
        title: body.title,
        kind: body.kind,
        by: user.userId,
      });
      await record({
        place,
        recordType: 'matter',
        recordId: made.id,
        change: { after: { title: made.title, kind: made.kind, state: made.state } },
      });
      return { status: 201, body: showMatter(made) };
    },
  }),

  route({
    method: 'get',
    path: '/matters/:id',
    permission: 'office.matter.view',
    kind: 'read',
    input: { params: z.object({ id: input.id() }) },
    async work({ tx, params, access }) {
      const { matter, business } = await findMatter(tx, params.id);
      enterBusiness(access, business);
      return {
        status: 200,
        body: {
          ...showMatter(matter),
          business: {
            id: business.id,
            code: business.code,
            name: business.name,
            state: business.state,
          },
        },
      };
    },
  }),

  route({
    method: 'patch',
    path: '/matters/:id',
    permission: 'office.matter.manage',
    kind: 'act',
    input: {
      params: z.object({ id: input.id() }),
      body: z
        .strictObject({ title: title.optional(), kind: kind.optional() })
        .refine((sent) => Object.keys(sent).length > 0, { error: 'Say what to change.' }),
    },
    async work({ tx, params, body, access, record, unchanged, vault }) {
      const { matter, business } = await findMatter(tx, params.id);
      const place = enterBusiness(access, business);

      const done = await changeMatter(tx, matter, business, body);
      if (done === 'unchanged') {
        unchanged();
        return { status: 200, body: showMatter(matter) };
      }
      // The Matter's folder in the vault carries its title: its papers follow the new one.
      if (done.after.title !== undefined) await papersFollow(tx, vault, business, matter, done.row);
      await record({
        place,
        recordType: 'matter',
        recordId: matter.id,
        change: { before: done.before, after: done.after },
      });
      return { status: 200, body: showMatter(done.row) };
    },
  }),

  route({
    method: 'post',
    path: '/matters/:id/close',
    permission: 'office.matter.manage',
    kind: 'act',
    input: { params: z.object({ id: input.id() }), body: z.strictObject({ reason }) },
    async work({ tx, now, params, body, access, record, unchanged }) {
      const { matter, business } = await findMatter(tx, params.id);
      const place = enterBusiness(access, business);

      const closed = await setMatterState(tx, matter, {
        state: 'closed',
        reason: body.reason,
        at: now,
      });
      if (closed === undefined) {
        unchanged();
        return { status: 200, body: showMatter((await findMatter(tx, params.id)).matter) };
      }
      await record({
        place,
        recordType: 'matter',
        recordId: closed.id,
        change: { before: { state: 'open' }, after: { state: 'closed', reason: body.reason } },
      });
      return { status: 200, body: showMatter(closed) };
    },
  }),

  route({
    method: 'post',
    path: '/matters/:id/reopen',
    permission: 'office.matter.manage',
    kind: 'act',
    input: { params: z.object({ id: input.id() }) },
    async work({ tx, params, access, record, unchanged }) {
      const { matter, business } = await findMatter(tx, params.id);
      const place = enterBusiness(access, business);

      const opened = await setMatterState(tx, matter, { state: 'open' });
      if (opened === undefined) {
        unchanged();
        return { status: 200, body: showMatter((await findMatter(tx, params.id)).matter) };
      }
      await record({
        place,
        recordType: 'matter',
        recordId: opened.id,
        change: {
          before: { state: 'closed', reason: matter.closed_reason },
          after: { state: 'open' },
        },
      });
      return { status: 200, body: showMatter(opened) };
    },
  }),

  route({
    method: 'post',
    path: '/matters/:id/merge',
    permission: 'office.matter.manage',
    kind: 'act',
    input: {
      params: z.object({ id: input.id() }),
      body: z.strictObject({ intoId: input.id('Pick the Matter to merge this one into.') }),
    },
    async work({ tx, params, body, access, record, vault }) {
      const { business } = await findMatter(tx, params.id);
      const place = enterBusiness(access, business);

      const { from, into, was } = await mergeMatter(tx, params.id, body.intoId);
      const papers = await papersFollow(tx, vault, business, from, into);
      await record({
        place,
        recordType: 'matter',
        recordId: from.id,
        change: {
          before: { state: was, title: from.title },
          after: { state: 'merged', mergedInto: into.id, intoTitle: into.title },
          papersMoved: papers,
        },
      });
      return { status: 200, body: showMatter(from) };
    },
  }),
];
