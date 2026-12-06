import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Knex } from 'knex';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PERSON } from '../../src/db/seeds/people-and-structure';
import { resetDatabase } from '../../src/db/setup';
import { devPartsFor } from '../../src/dev/routes';
import { adminOfTestDb, appOfTestDb } from '../db/support';
import { realApp } from '../support/app';
import { platform } from '../support/passes';
import { unguarded } from '../support/routes';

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

const inDevelopment = () => realApp(db, { dev: { privateKey: platform.privateKey } });
const elsewhere = () => realApp(db);

describe('the stand-in for UOS sign-in exists only in development', () => {
  it('without it, its addresses are like any address that does not exist: 401 without a pass', async () => {
    expect((await request(elsewhere()).get('/dev/people')).status).toBe(401);
    expect((await request(elsewhere()).post('/dev/pass').send({ person: 'anand' })).status).toBe(
      401,
    );
    expect(unguarded(elsewhere())).toEqual([]);
  });

  it('a production server is given none of it, whatever key files the machine holds', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'office-dev-'));
    mkdirSync(path.join(root, 'keys'));
    writeFileSync(
      path.join(root, 'keys/dev-private.pem'),
      platform.privateKey.export({ type: 'pkcs8', format: 'pem' }),
    );

    expect(devPartsFor('production', root)).toBeUndefined();
    expect(devPartsFor('test', root)).toBeUndefined();
    expect(devPartsFor('development', root)?.privateKey.type).toBe('private');
    // A development machine that never made its key pair gets none either.
    expect(
      devPartsFor('development', mkdtempSync(path.join(tmpdir(), 'office-dev-'))),
    ).toBeUndefined();
  });

  it('in development it adds two addresses with no pass check, and only those two', () => {
    expect(unguarded(inDevelopment())).toEqual(['GET (router)/people', 'POST (router)/pass']);
  });
});

describe('the dev page asks it for the made-up people, and for a pass', () => {
  it('lists the sixteen made-up people, each with their campus', async () => {
    const res = await request(inDevelopment()).get('/dev/people');
    const people = (res.body as { people: { key: string; name: string; campus: string }[] }).people;

    expect(res.status).toBe(200);
    expect(people).toHaveLength(Object.keys(PERSON).length);
    expect(people).toContainEqual({
      key: 'babu',
      name: 'Babu',
      campus: 'Head Office',
      organisation: 'First organisation',
    });
    expect(people).toContainEqual({
      key: 'ravi',
      name: 'Ravi',
      campus: 'North Office',
      organisation: 'Second organisation',
    });
  });

  it('gives a pass for one of them, which the pass check accepts as that person', async () => {
    const app = inDevelopment();
    const issued = await request(app).post('/dev/pass').send({ person: 'babu' });
    const pass = (issued.body as { pass: string }).pass;

    const who = await request(app).get('/me').set('Authorization', `Bearer ${pass}`);

    expect(issued.status).toBe(200);
    expect((who.body as { person: { name: string } }).person.name).toBe('Babu');
  });

  it('gives no pass for anyone else, and says so in plain words', async () => {
    const app = inDevelopment();

    for (const body of [{ person: 'nobody' }, {}, { person: 'babu', scope: 'ALL' }]) {
      const res = await request(app).post('/dev/pass').send(body);

      expect(res.status, JSON.stringify(body)).toBe(400);
      expect((res.body as { code: string }).code).toBe('INVALID_INPUT');
    }
    expect((await request(app).post('/dev/pass').send({ person: 'nobody' })).body).toEqual({
      error: 'Pick one of the made-up people.',
      code: 'INVALID_INPUT',
    });
  });
});
