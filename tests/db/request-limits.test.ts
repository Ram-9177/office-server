import express from 'express';
import type { Knex } from 'knex';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectAsApp, REQUEST_LIMITS } from '../../src/db/knex';
import { inScope } from '../../src/db/scope';
import { PERSON } from '../../src/db/seeds/people-and-structure';
import { resetDatabase } from '../../src/db/setup';
import { createErrorHandler } from '../../src/http/errors';
import { adminOfTestDb, appOfTestDb, makeNotesTable, rows, scopeOf, testSettings } from './support';

let admin: Knex;
let db: Knex;
let hasty: Knex;
beforeAll(async () => {
  admin = adminOfTestDb();
  db = appOfTestDb();
  const settings = testSettings();
  hasty = connectAsApp({ ...settings, name: settings.testName }, { statementMs: 200, lockMs: 100 });
  await resetDatabase(admin);
  await makeNotesTable(admin);
});
afterAll(async () => {
  await Promise.all([admin.destroy(), db.destroy(), hasty.destroy()]);
});

const limitsOf = async (connection: Knex) => {
  const [statement] = await rows<{ statement_timeout: string }>(
    connection,
    'show statement_timeout',
  );
  const [lock] = await rows<{ lock_timeout: string }>(connection, 'show lock_timeout');
  return [statement?.statement_timeout, lock?.lock_timeout];
};
const codeOf = (act: Promise<unknown>) =>
  act.then(
    () => 'no error',
    (err: unknown) => (err as { code?: string }).code,
  );

describe('a request cannot hold the database for ever (question 22, proposed)', () => {
  it('every connection of the API has a limit for a statement and for a lock; migrations have none', async () => {
    expect(REQUEST_LIMITS).toEqual({ statementMs: 5000, lockMs: 2000 });
    expect(await limitsOf(db)).toEqual(['5s', '2s']);
    expect(await limitsOf(hasty)).toEqual(['200ms', '100ms']);
    expect(await limitsOf(admin)).toEqual(['0', '0']);
  });

  it('a statement that runs past the limit is stopped, and what its request did is undone', async () => {
    const scope = scopeOf(PERSON.anand);
    const write = (tx: Knex.Transaction) =>
      tx.raw(`insert into office.test_notes (org_id, campus_id, note) values (?, ?, 'half done')`, [
        PERSON.anand.orgId,
        PERSON.anand.campusId,
      ]);

    const code = await codeOf(
      inScope(hasty, scope, async (tx) => {
        await write(tx);
        await tx.raw('select pg_sleep(1)');
      }),
    );

    expect(code).toBe('57014');
    const kept = await inScope(db, scope, (tx) =>
      tx.withSchema('office').table('test_notes').where('note', 'half done').select('id'),
    );
    expect(kept).toHaveLength(0);
  });

  it('a request that waits for a lock someone else holds is stopped too, and the holder is not disturbed', async () => {
    const scope = scopeOf(PERSON.anand);
    await inScope(db, scope, (tx) =>
      tx.raw(`insert into office.test_notes (org_id, campus_id, note) values (?, ?, 'locked')`, [
        PERSON.anand.orgId,
        PERSON.anand.campusId,
      ]),
    );
    const take = `select 1 from office.test_notes where note = 'locked' for update`;

    const code = await inScope(db, scope, async (holder) => {
      await holder.raw(take);
      const waited = await codeOf(inScope(hasty, scope, (tx) => tx.raw(take)));
      await holder.raw(`update office.test_notes set note = 'still mine' where note = 'locked'`);
      return waited;
    });

    expect(code).toBe('55P03');
  });
});

describe('what the person is told when the database is too busy', () => {
  const answerTo = (err: unknown) => {
    const reported: unknown[] = [];
    const app = express();
    app.get('/', () => {
      throw err;
    });
    app.use(createErrorHandler((seen) => reported.push(seen)));
    return request(app)
      .get('/')
      .then((res) => ({
        status: res.status,
        body: res.body as unknown,
        reported: reported.length,
      }));
  };
  const busy = {
    status: 503,
    body: {
      error: 'The server is busy. Nothing was changed. Please try again in a moment.',
      code: 'BUSY',
    },
    reported: 1,
  };

  it('a stopped statement, a lock not had, and no free connection: 503, in plain words, and it is reported', async () => {
    expect(
      await answerTo(Object.assign(new Error('canceling statement'), { code: '57014' })),
    ).toEqual(busy);
    expect(
      await answerTo(Object.assign(new Error('lock not available'), { code: '55P03' })),
    ).toEqual(busy);
    const noConnection = new Error('Knex: Timeout acquiring a connection.');
    noConnection.name = 'KnexTimeoutError';
    expect(await answerTo(noConnection)).toEqual(busy);
  });

  it('any other fault of the database is still a fault of ours, and says nothing of what it was', async () => {
    const fault = await answerTo(
      Object.assign(new Error('relation "x" does not exist'), { code: '42P01' }),
    );
    expect(fault).toMatchObject({ status: 500, body: { code: 'INTERNAL_ERROR' }, reported: 1 });
    expect(JSON.stringify(fault.body)).not.toContain('relation');
  });
});
