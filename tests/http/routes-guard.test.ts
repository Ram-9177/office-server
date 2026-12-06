import express, { Router } from 'express';
import type { Knex } from 'knex';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { OFFICE_CATALOGUE } from '../../src/access';
import { PERSON } from '../../src/db/seeds/people-and-structure';
import { resetDatabase } from '../../src/db/setup';
import { mountRoutes, route, RouteError, type RouteDefinition } from '../../src/http/route';
import { OFFICE_ROUTES } from '../../src/routes';
import { adminOfTestDb, appOfTestDb, rows, superuserOfTestDb } from '../db/support';
import { realApp } from '../support/app';
import { clockAt, passFor } from '../support/passes';
import { CATALOGUE, makeRequestsTable, ROUTES } from '../support/requests-feature';
import { giveRole, BUSINESS } from '../support/roles';
import { routesOf, unguarded } from '../support/routes';
import { sourceFilesWith } from '../support/source';

let admin: Knex;
let db: Knex;
let root: Knex;
const reported: unknown[] = [];

beforeAll(async () => {
  admin = adminOfTestDb();
  db = appOfTestDb();
  root = superuserOfTestDb();
  await resetDatabase(admin);
  await makeRequestsTable(admin);
  await giveRole(root, PERSON.babu, 'cook', { businessId: BUSINESS.uni.id });
  await giveRole(root, PERSON.anand, 'manager', { businessId: BUSINESS.uni.id });
});
afterAll(async () => {
  await root.raw('drop table if exists office.test_requests');
  await Promise.all([admin.destroy(), db.destroy(), root.destroy()]);
});

const MAIN = { campusId: PERSON.babu.campusId, businessId: BUSINESS.uni.id };
const SAI = { campusId: PERSON.babu.campusId, businessId: BUSINESS.trust.id };
const as = (person: Parameters<typeof passFor>[0]) => ({
  Authorization: `Bearer ${passFor(person)}`,
});
const appWith = (routes: readonly RouteDefinition[]) =>
  realApp(db, {
    clock: clockAt(),
    catalogue: CATALOGUE,
    routes,
    report: (err) => reported.push(err),
  });
const requestsInTable = async () =>
  (await rows<{ n: number }>(root, 'select count(*)::int as n from office.test_requests'))[0]?.n;

describe('every route except /health has a permission check', () => {
  it("Office's own app: each route was made from a definition, and asks for a permission of the catalogue", () => {
    const app = realApp(db);
    const mounted = routesOf(app);

    expect(unguarded(app)).toEqual([]);
    expect(mounted.map((each) => each.name)).toContain('GET (router)/health');
    expect(mounted).toHaveLength(OFFICE_ROUTES.length + 1);
    for (const each of OFFICE_ROUTES) {
      expect(OFFICE_CATALOGUE.knows(each.permission), `${each.method} ${each.path}`).toBe(true);
    }
  });

  it('with a feature mounted, each of its routes is found with the permission it asks for', () => {
    const found = routesOf(appWith(ROUTES))
      .filter((each) => each.definition !== undefined)
      .map((each) => [each.name, each.definition?.permission, each.definition?.kind]);

    expect(found).toEqual([
      ['GET /requests', 'office.request.view', 'read'],
      ['GET /requests/:id', 'office.request.view', 'read'],
      ['POST /requests', 'office.request.raise', 'act'],
      ['POST /requests/:id/approve', 'office.request.approve', 'act'],
      ['PUT /businesses/:businessId/settings/request.max_quantity', 'office.request.limit', 'act'],
    ]);
  });

  it('a route added by hand, with no check, is found out', () => {
    const app = appWith(ROUTES);
    app.get('/open', (_req, res) => res.json({ open: true }));
    app.post('/open', (_req, res) => res.json({ open: true }));

    expect(unguarded(app)).toEqual(['GET /open', 'POST /open']);
  });

  it('so is one hidden inside a router', () => {
    const app = appWith(ROUTES);
    const side = Router();
    side.delete('/everything', (_req, res) => res.json({ gone: true }));
    app.use('/side', side);

    expect(unguarded(app)).toEqual(['DELETE (router)/everything']);
  });

  it('in the code, only the wrapper, /health and the dev-only parts add a route to Express', () => {
    const adds = /\.(get|post|put|patch|delete|all|route)\(\s*['"`/]|\bRouter\(/;

    // The dev-only stand-in for sign-in and the dev-only bench are the other places; tests of their own
    // hold each to development, and the bench behind the pass check.
    expect(sourceFilesWith(adds)).toEqual([
      'dev/bench-routes.ts',
      'dev/bench-vault.ts',
      'dev/routes.ts',
      'routes/health.ts',
      // The first-visit setup: nobody has a pass before the office exists (Batch 16). Its own tests.
      'setup/routes.ts',
      'signin/routes.ts',
    ]);
    expect(sourceFilesWith(/app\[\w+(\.\w+)?\]\(/)).toEqual(['http/route.ts']);
  });
});

describe('a list of routes that is not right is refused before the server starts', () => {
  const work = () => Promise.resolve({ status: 200, body: {} });
  const refusedFor = (routes: RouteDefinition[]): string[] => {
    try {
      mountRoutes(express(), routes, { db, catalogue: CATALOGUE, clock: clockAt() });
      return [];
    } catch (err) {
      if (err instanceof RouteError) return err.problems;
      throw err;
    }
  };
  const read = { method: 'get', kind: 'read', permission: 'office.request.view', work } as const;

  it('a permission that is not in the catalogue', () => {
    const problems = refusedFor([
      route({ ...read, path: '/requests', permission: 'office.request.veiw' }),
    ]);

    expect(problems).toEqual([
      'GET /requests asks for "office.request.veiw", which is not in the catalogue.',
    ]);
  });

  it('a read that is not a GET, and an act that is one', () => {
    const problems = refusedFor([
      route({ ...read, path: '/a', method: 'post' }),
      route({ ...read, path: '/b', kind: 'act' }),
    ]);

    expect(problems).toEqual([
      'POST /a: a read is a GET, and an act is never a GET.',
      'GET /b: a read is a GET, and an act is never a GET.',
    ]);
  });

  it('the address of /health, an address with no slash, or the same route twice', () => {
    const problems = refusedFor([
      route({ ...read, path: '/health' }),
      route({ ...read, path: 'requests' }),
      route({ ...read, path: '/requests' }),
      route({ ...read, path: '/requests' }),
    ]);

    expect(problems).toEqual([
      'GET /health cannot have that address.',
      'GET requests cannot have that address.',
      'GET /requests is there twice.',
    ]);
  });

  it('an id in the address that the route does not say how to check', () => {
    const problems = refusedFor([
      route({ ...read, path: '/requests/:id' }),
      route({
        ...read,
        path: '/businesses/:businessId/requests',
        input: { query: z.strictObject({}) },
      }),
    ]);

    expect(problems).toEqual([
      'GET /requests/:id has an id in its address and does not say how it is checked.',
      'GET /businesses/:businessId/requests has an id in its address and does not say how it is checked.',
    ]);
  });

  it('the same route twice, though the id has another name', () => {
    const params = z.object({ id: z.uuid() });
    const other = z.object({ request: z.uuid() });
    const problems = refusedFor([
      route({ ...read, path: '/requests/:id', input: { params } }),
      route({ ...read, path: '/requests/:request', input: { params: other } }),
    ]);

    expect(problems).toEqual(['GET /requests/:request is there twice.']);
  });

  it('an act that is about no place: an act always has one', () => {
    const problems = refusedFor([
      route({
        method: 'post',
        path: '/things',
        permission: 'office.request.raise',
        kind: 'act',
        place: 'anywhere',
        work,
      }),
    ]);

    expect(problems).toEqual([
      'POST /things is an act, and an act always has a place: it cannot be for "anywhere".',
    ]);
  });

  it('and then nothing at all is mounted', () => {
    const app = express();

    expect(() =>
      mountRoutes(app, [route({ ...read, path: '/fine' }), route({ ...read, path: '/health' })], {
        db,
        catalogue: CATALOGUE,
        clock: clockAt(),
      }),
    ).toThrow(RouteError);
    expect((app as unknown as { _router?: unknown })._router).toBeUndefined();
  });

  it('the real app is built with the real list, so a slip there stops the server from starting', () => {
    expect(() => realApp(db, { routes: [route({ ...read, path: '/requests' })] })).toThrow(
      /not in the catalogue/,
    );
  });
});

describe('a slip in a route fails loudly, and keeps nothing', () => {
  const body = z.strictObject({});
  const insert = (tx: Knex.Transaction, user: { orgId: string; userId: string }) =>
    tx.withSchema('office').table('test_requests').insert({
      org_id: user.orgId,
      campus_id: MAIN.campusId,
      business_id: MAIN.businessId,
      quantity: 1,
      cost: 40,
      raised_by: user.userId,
    });
  const FAULTY: RouteDefinition[] = [
    route({
      method: 'get',
      path: '/faulty/never-asks-here',
      permission: 'office.request.view',
      kind: 'read',
      work: () => Promise.resolve({ status: 200, body: { leaked: 'every office' } }),
    }),
    route({
      method: 'post',
      path: '/faulty/act-without-history',
      permission: 'office.request.raise',
      kind: 'act',
      input: { body },
      async work({ tx, user, access }) {
        access.requireAt(MAIN);
        await insert(tx, user);
        return { status: 201, body: { done: true } };
      },
    }),
    route({
      method: 'post',
      path: '/faulty/history-for-another-place',
      permission: 'office.request.raise',
      kind: 'act',
      input: { body },
      async work({ tx, user, access, record }) {
        access.requireAt(MAIN);
        await insert(tx, user);
        await record({
          place: SAI,
          recordType: 'test_request',
          recordId: '0c000000-0000-4000-8000-000000000001',
          change: {},
        });
        return { status: 201, body: { done: true } };
      },
    }),
    route({
      method: 'get',
      path: '/faulty/read-that-writes-history',
      permission: 'office.request.view',
      kind: 'read',
      async work({ access, record }) {
        access.requireAt(MAIN);
        await record({
          place: MAIN,
          recordType: 'test_request',
          recordId: '0c000000-0000-4000-8000-000000000001',
          change: {},
        });
        return { status: 200, body: {} };
      },
    }),
    route({
      method: 'get',
      path: '/about-no-business',
      permission: 'office.request.view',
      kind: 'read',
      place: 'anywhere',
      work: ({ user }) => Promise.resolve({ status: 200, body: { you: user.userId } }),
    }),
  ];
  const fault = {
    error: 'Something went wrong on our side. Please try again.',
    code: 'INTERNAL_ERROR',
  };

  it('a route that answers without asking "here?" gives nothing away', async () => {
    reported.length = 0;

    const res = await request(appWith(FAULTY)).get('/faulty/never-asks-here').set(as(PERSON.babu));

    expect([res.status, res.body]).toEqual([500, fault]);
    expect(res.text).not.toContain('leaked');
    expect(String(reported[0])).toContain(
      'GET /faulty/never-asks-here answered without asking whether the person may do this here.',
    );
  });

  it('an act that answers without writing the history is undone', async () => {
    reported.length = 0;
    const before = await requestsInTable();

    const res = await request(appWith(FAULTY))
      .post('/faulty/act-without-history')
      .set(as(PERSON.babu))
      .send({});

    expect([res.status, res.body]).toEqual([500, fault]);
    expect(await requestsInTable()).toBe(before);
    expect(String(reported[0])).toContain('is an act, and answered without writing the history.');
  });

  it('an act cannot write history for a place it did not ask for', async () => {
    reported.length = 0;
    const before = await requestsInTable();

    const res = await request(appWith(FAULTY))
      .post('/faulty/history-for-another-place')
      .set(as(PERSON.babu))
      .send({});

    expect(res.status).toBe(500);
    expect(await requestsInTable()).toBe(before);
    expect(String(reported[0])).toContain('used a place it had not asked for with requireAt.');
  });

  it('a read cannot write history', async () => {
    reported.length = 0;
    const before = await rows(root, 'select count(*)::int as n from office.history');

    const res = await request(appWith(FAULTY))
      .get('/faulty/read-that-writes-history')
      .set(as(PERSON.babu));

    expect(res.status).toBe(500);
    expect(await rows(root, 'select count(*)::int as n from office.history')).toEqual(before);
    expect(String(reported[0])).toContain('is a read: record() is for an act.');
  });

  it('what a route does not name, it is not given: a query or a body it has no shape for never reaches its work', async () => {
    const seen: unknown[] = [];
    const quiet = route({
      method: 'post',
      path: '/quiet',
      permission: 'office.request.raise',
      kind: 'act',
      work({ query, body, access, unchanged }) {
        access.requireAt(MAIN);
        unchanged();
        seen.push(query, body);
        return Promise.resolve({ status: 200, body: {} });
      },
    });

    const res = await request(appWith([quiet]))
      .post('/quiet?cost=1')
      .set(as(PERSON.babu))
      .send({ raisedBy: PERSON.anand.id });

    expect(res.status).toBe(200);
    expect(seen).toEqual([undefined, undefined]);
  });

  it('a route that is about no office says so, and then needs the permission somewhere only', async () => {
    const holder = await request(appWith(FAULTY)).get('/about-no-business').set(as(PERSON.babu));
    const nobody = await request(appWith(FAULTY)).get('/about-no-business').set(as(PERSON.sagar));

    expect([holder.status, holder.body]).toEqual([200, { you: PERSON.babu.id }]);
    expect(nobody.status).toBe(403);
  });
});
