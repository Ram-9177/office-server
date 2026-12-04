import express from 'express';
import request from 'supertest';
import type { Knex } from 'knex';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { appOfTestDb } from './db/support';
import { realApp } from './support/app';
import { passFor } from './support/passes';
import { createErrorHandler, notFound } from '../src/http/errors';

let db: Knex;
beforeAll(() => {
  db = appOfTestDb();
});
afterAll(async () => {
  await db.destroy();
});
const theApp = () => realApp(db);

describe('GET /health', () => {
  it('answers 200 without a pass', async () => {
    const res = await request(theApp()).get('/health');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok' });
  });

  it('answers in JSON', async () => {
    const res = await request(theApp()).get('/health');

    expect(res.headers['content-type']).toMatch(/application\/json/);
  });

  it('does not say what the server is built with', async () => {
    const res = await request(theApp()).get('/health');

    expect(res.headers['x-powered-by']).toBeUndefined();
  });
});

describe('an address that does not exist, asked for by someone who is signed in', () => {
  it('gets a 404 in JSON, with a sentence a person can read and a short code', async () => {
    const res = await request(theApp())
      .get('/no-such-thing')
      .set('Authorization', `Bearer ${passFor()}`);

    expect(res.status).toBe(404);
    expect(res.headers['content-type']).toMatch(/application\/json/);
    expect(res.body).toEqual({ error: 'There is nothing at this address.', code: 'NOT_FOUND' });
  });
});

describe('a failure inside the server', () => {
  // A small app with one route that breaks, and the same two handlers the real app ends with.
  function appThatBreaks(report: (err: unknown) => void = () => {}) {
    const app = express();
    app.get('/boom', () => {
      throw new Error('the database password is hunter2');
    });
    app.use(notFound);
    app.use(createErrorHandler(report));
    return app;
  }

  it('gets a 500 in JSON that a person can read', async () => {
    const res = await request(appThatBreaks()).get('/boom');

    expect(res.status).toBe(500);
    expect(res.body).toEqual({
      error: 'Something went wrong on our side. Please try again.',
      code: 'INTERNAL_ERROR',
    });
  });

  it('never sends the details of the failure to the caller', async () => {
    const res = await request(appThatBreaks()).get('/boom');

    expect(res.text).not.toContain('hunter2');
    expect(res.text).not.toContain('Error:');
  });

  it('still hands the failure to whoever keeps the log, once', async () => {
    const seen: unknown[] = [];

    await request(appThatBreaks((err) => seen.push(err))).get('/boom');

    expect(seen).toHaveLength(1);
    expect(seen[0]).toBeInstanceOf(Error);
  });
});
