import request from 'supertest';
import type { Knex } from 'knex';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { appOfTestDb } from '../db/support';
import { realApp } from '../support/app';
import { passFor } from '../support/passes';
import { filesUnder, fromSrc, sourceFilesWith, SRC } from '../support/source';

let db: Knex;
beforeAll(() => {
  db = appOfTestDb();
});
afterAll(async () => {
  await db.destroy();
});
const app = () => realApp(db);

describe('the app and the pass', () => {
  it('GET /health still needs no pass', async () => {
    const res = await request(app()).get('/health');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok' });
  });

  it('any other address is refused without a pass, before it is even looked for', async () => {
    for (const address of ['/no-such-thing', '/health/more', '/businesses', '/']) {
      const res = await request(app()).get(address);

      expect([address, res.status, res.body]).toEqual([
        address,
        401,
        { error: 'Please sign in again.', code: 'NOT_SIGNED_IN' },
      ]);
    }
  });

  it('a call that changes something is refused the same way', async () => {
    const res = await request(app()).post('/requisitions').send({ anything: true });

    expect(res.status).toBe(401);
  });

  it('a good pass gets past the check: an address that does not exist is then a plain 404', async () => {
    const res = await request(app())
      .get('/no-such-thing')
      .set('Authorization', `Bearer ${passFor()}`);

    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: 'There is nothing at this address.', code: 'NOT_FOUND' });
  });
});

describe('who reads the pass', () => {
  const outsideAuth = filesUnder(SRC)
    .map(fromSrc)
    .filter((file) => !file.startsWith('auth/'));

  it('there is code outside src/auth to look at', () => {
    expect(outsideAuth.length).toBeGreaterThan(5);
  });

  it('no file outside src/auth reads the Authorization line, the word Bearer or the pass library', () => {
    const reads = sourceFilesWith(/authorization|bearer|jsonwebtoken|\bjwt\b/i).filter((file) =>
      outsideAuth.includes(file),
    );

    expect(reads).toEqual([]);
  });
});
