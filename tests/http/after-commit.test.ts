import express, { type Express } from 'express';
import type { Knex } from 'knex';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { requirePass } from '../../src/auth';
import { inScope } from '../../src/db/scope';
import { PERSON } from '../../src/db/seeds/people-and-structure';
import { resetDatabase } from '../../src/db/setup';
import { createErrorHandler, Refusal } from '../../src/http/errors';
import { transactional, type RequestContext, type Reply } from '../../src/http/transaction';
import { adminOfTestDb, appOfTestDb, scopeOf } from '../db/support';
import { clockAt, MODULE_ID, passFor, platform } from '../support/passes';

let admin: Knex;
let db: Knex;
beforeAll(async () => {
  admin = adminOfTestDb();
  db = appOfTestDb();
  await resetDatabase(admin);
});
afterAll(async () => {
  await Promise.all([admin.destroy(), db.destroy()]);
});

const reported: unknown[] = [];
function appWith(work: (context: RequestContext) => Promise<Reply>): Express {
  const app = express();
  app.use(requirePass({ publicKey: platform.publicKey, moduleId: MODULE_ID, clock: clockAt() }));
  app.post(
    '/try',
    transactional(db, work, (err) => reported.push(err)),
  );
  app.use(createErrorHandler(() => undefined));
  return app;
}
const call = (app: Express) =>
  request(app)
    .post('/try')
    .set('Authorization', `Bearer ${passFor(PERSON.anand)}`);

const makeBusiness = (tx: Knex.Transaction, code: string) =>
  tx
    .withSchema('office')
    .table('businesses')
    .insert({
      org_id: PERSON.anand.orgId,
      campus_id: PERSON.anand.campusId,
      code,
      name: `After commit ${code}`,
      kind: 'company',
      created_by: PERSON.anand.id,
    });
const isThere = async (code: string): Promise<boolean> =>
  (await inScope(db, scopeOf(PERSON.anand), (trx) =>
    trx.withSchema('office').table('businesses').where('code', code).first<object | undefined>(),
  )) !== undefined;

describe('work left for after the commit', () => {
  it('runs once the request is saved for good: by then another connection sees what it wrote', async () => {
    const seen: string[] = [];
    const app = appWith(async ({ tx, afterCommit }) => {
      await makeBusiness(tx, 'AC1');
      afterCommit(async () => {
        seen.push(`later: saved=${String(await isThere('AC1'))}`);
      });
      seen.push(`work: saved=${String(await isThere('AC1'))}`);
      return { status: 200, body: { ok: true } };
    });

    expect((await call(app)).status).toBe(200);
    expect(seen).toEqual(['work: saved=false', 'later: saved=true']);
  });

  it('never runs when the request was refused or failed: nothing was saved, so nothing is cleaned up', async () => {
    let ran = 0;
    const refused = appWith(async ({ tx, afterCommit }) => {
      await makeBusiness(tx, 'AC2');
      afterCommit(() => Promise.resolve(void (ran += 1)));
      throw new Refusal(409, 'NOT_NOW', 'Not now.');
    });
    const failed = appWith(({ afterCommit }) => {
      afterCommit(() => Promise.resolve(void (ran += 1)));
      return Promise.resolve({ status: 500, body: {} });
    });

    expect((await call(refused)).status).toBe(409);
    expect((await call(failed)).status).toBe(500);
    expect(ran).toBe(0);
    expect(await isThere('AC2')).toBe(false);
  });

  it('a failure there does not undo the request or stop what follows it: it is reported', async () => {
    const seen: string[] = [];
    reported.length = 0;
    const app = appWith(async ({ tx, afterCommit }) => {
      await makeBusiness(tx, 'AC3');
      afterCommit(() => Promise.reject(new Error('the vault was away')));
      afterCommit(() => Promise.resolve(void seen.push('second')));
      return { status: 201, body: { ok: true } };
    });

    const res = await call(app);

    expect(res.status).toBe(201);
    expect(res.body).toEqual({ ok: true });
    expect(await isThere('AC3')).toBe(true);
    expect(seen).toEqual(['second']);
    expect(reported.map((err) => (err as Error).message)).toEqual(['the vault was away']);
  });
});
