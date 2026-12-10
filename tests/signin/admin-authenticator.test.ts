import type { Knex } from 'knex';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CAMPUS, ORG, PERSON } from '../../src/db/seeds/people-and-structure';
import { resetDatabase } from '../../src/db/setup';
import { codeAt, stepOf } from '../../src/signin/secrets';
import { adminOfTestDb, appOfTestDb } from '../db/support';
import { realApp } from '../support/app';
import { office } from '../support/office';
import { clockAt, platform } from '../support/passes';

/**
 * Security, 10 Dec 2026 (Sri: "this is having the confidential data"): a login that can give people
 * logins and roles must have an authenticator. Until it has one, it can only reach its own sign-in
 * page, to set one up. Everyone else works as before.
 */
let admin: Knex;
let db: Knex;
const clock = clockAt();
const signIn = {
  privateKey: platform.privateKey,
  office: () => Promise.resolve({ orgId: ORG.a, campusId: CAMPUS.aMain.id }),
  passMinutes: 480,
};
const strict = () => realApp(db, { clock, signIn, adminsNeedAuthenticator: true });
const farah = () => office(db, { clock, signIn }).as(PERSON.msFarah, clock.now());

async function signedInAs(name: string, login: string, role: string): Promise<string> {
  const made = await farah().post('/people', {
    name,
    login,
    mail: false,
    roles: [{ role }],
  });
  expect(made.status).toBe(201);
  const given = (made.body as { login: { temporaryPassword: string } }).login.temporaryPassword;
  const first = await request(strict())
    .post('/signin/first')
    .send({ login, password: given, newPassword: 'mangoes in the summer' });
  expect(first.status).toBe(200);
  return (first.body as { pass: string }).pass;
}
const call = (pass: string) => ({
  get: (address: string) => request(strict()).get(address).set('Authorization', `Bearer ${pass}`),
  post: (address: string, body: object = {}) =>
    request(strict()).post(address).set('Authorization', `Bearer ${pass}`).send(body),
});

beforeAll(async () => {
  admin = adminOfTestDb();
  db = appOfTestDb();
  await resetDatabase(admin);
});
afterAll(async () => {
  await db.destroy();
  await admin.destroy();
});

describe('an admin authenticator is the office’s choice (Sri, 10 Dec)', () => {
  it('by default an admin with no authenticator works as before', async () => {
    const pass = await signedInAs('Uma', 'uma', 'admin');
    expect((await call(pass).get('/people')).status).toBe(200);
  });
});

describe('when the office switches it on, an admin login needs an authenticator', () => {
  it('without one, only its own sign-in page answers; after setting it up, everything does', async () => {
    expect(
      (await farah().put('/settings/signin.admin_needs_authenticator', { value: true })).status,
    ).toBe(200);
    const pass = await signedInAs('Nila', 'nila', 'admin');
    const people = await call(pass).get('/people');
    expect([people.status, (people.body as { code: string }).code]).toEqual([
      403,
      'AUTHENTICATOR_NEEDED',
    ]);
    expect((people.body as { error: string }).error).toMatch(/authenticator/i);
    expect((await call(pass).get('/me')).status).toBe(200);

    const started = await call(pass).post('/me/authenticator');
    expect(started.status).toBe(200);
    const key = (started.body as { key: string }).key;
    const confirmed = await call(pass).post('/me/authenticator/confirm', {
      code: codeAt(key, stepOf(clock.now())),
    });
    expect(confirmed.status).toBe(200);
    expect((await call(pass).get('/people')).status).toBe(200);
  });

  it('a staff login works as before, with no authenticator', async () => {
    const pass = await signedInAs('Arun', 'arun', 'staff');
    expect((await call(pass).get('/me')).status).toBe(200);
    expect((await call(pass).get('/businesses')).status).not.toBe(403);
  });
});
