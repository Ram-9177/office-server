import type { Knex } from 'knex';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { MATTER } from '../../src/db/seeds/businesses';
import { CAMPUS, ORG, PERSON } from '../../src/db/seeds/people-and-structure';
import { resetDatabase } from '../../src/db/setup';
import { COSTLY, proxiesFrom } from '../../src/http/limits';
import { makeDocx } from '../../src/text/extract';
import { adminOfTestDb, appOfTestDb } from '../db/support';
import { realApp } from '../support/app';
import { no, office } from '../support/office';
import { clockAt, passFor, platform } from '../support/passes';

/**
 * Batch 21, Sri's 20-point check: a pass ends when its owner signs out, changes the password, or has
 * the login reset or switched off; too many calls are refused; one person, or the office in a month,
 * cannot use the AI past the admin's limits.
 */
let admin: Knex;
let db: Knex;
const clock = clockAt();
const signIn = {
  privateKey: platform.privateKey,
  office: () => Promise.resolve({ orgId: ORG.a, campusId: CAMPUS.aMain.id }),
  passMinutes: 480,
};
type Person = Parameters<ReturnType<typeof office>['as']>[0];
const as = (person: Person) => office(db, { clock, signIn }).as(person, clock.now());
const later = (seconds = 60) => clock.set(new Date(clock.now().getTime() + seconds * 1000));
const withPass = (pass: string, app = realApp(db, { clock, signIn })) => ({
  get: (address: string) => request(app).get(address).set('Authorization', `Bearer ${pass}`),
  post: (address: string, body: object = {}) =>
    request(app).post(address).set('Authorization', `Bearer ${pass}`).send(body),
});

async function loginFor(person: Person, name: string) {
  const given = (await as(PERSON.msFarah).post('/logins', { userId: person.id, login: name }))
    .body as { id: string; temporaryPassword: string };
  const first = await request(realApp(db, { clock, signIn })).post('/signin/first').send({
    login: name,
    password: given.temporaryPassword,
    newPassword: 'monsoon over the godavari',
  });
  expect(first.status).toBe(200);
  later();
  return { id: given.id, pass: (first.body as { pass: string }).pass };
}

let paperId: string;

beforeAll(async () => {
  admin = adminOfTestDb();
  db = appOfTestDb();
  await resetDatabase(admin);
  const arrival = (await as(PERSON.babu).drop('Lease.docx', makeDocx(['Lease', 'The rent.'])))
    .body as { id: string };
  later();
  paperId = (
    (
      await as(PERSON.babu).post(`/inbox/${arrival.id}/file`, {
        matterId: MATTER.uniGeneral.id,
        room: 'working',
        docType: 'letter',
        title: 'Lease',
      })
    ).body as { id: string }
  ).id;
  later();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});
afterAll(async () => {
  await Promise.all([admin.destroy(), db.destroy()]);
});

describe('a pass ends when it should (point 10)', () => {
  it('signing out ends every pass of the person at once, on every device', async () => {
    const { pass } = await loginFor(PERSON.babu, 'babu');
    const phone = passFor(PERSON.babu, clock.now());
    expect((await withPass(pass).get('/me/login')).status).toBe(200);
    expect((await withPass(phone).get('/me/login')).status).toBe(200);
    const out = await withPass(pass).post('/me/sign-out');
    expect(out.status).toBe(200);
    expect(no(await withPass(pass).get('/me/login')).slice(0, 2)).toEqual([401, 'NOT_SIGNED_IN']);
    expect(no(await withPass(phone).get('/me/login'))[0]).toBe(401);
    // Signing in again afterwards works.
    later();
    const again = await request(realApp(db, { clock, signIn }))
      .post('/signin')
      .send({ login: 'babu', password: 'monsoon over the godavari' });
    expect(again.status).toBe(200);
    expect((await withPass((again.body as { pass: string }).pass).get('/me/login')).status).toBe(
      200,
    );
  });

  it('a new password ends every other pass, and keeps the one it was changed with', async () => {
    const { pass } = await loginFor(PERSON.kiran, 'kiran');
    const other = passFor(PERSON.kiran, new Date(clock.now().getTime() - 120_000));
    expect((await withPass(other).get('/me/login')).status).toBe(200);
    const changed = await withPass(pass).post('/me/password', {
      current: 'monsoon over the godavari',
      next: 'krishna flows past vijayawada',
    });
    expect(changed.status).toBe(200);
    expect((await withPass(pass).get('/me/login')).status).toBe(200);
    expect(no(await withPass(other).get('/me/login'))[0]).toBe(401);
  });

  it('a login the admin switches off or resets is signed out at once', async () => {
    const { id, pass } = await loginFor(PERSON.suresh, 'suresh');
    expect((await withPass(pass).get('/me/login')).status).toBe(200);
    later(1);
    expect((await as(PERSON.msFarah).post(`/logins/${id}/switch`, { on: false })).status).toBe(200);
    expect(no(await withPass(pass).get('/me/login'))[0]).toBe(401);
  });
});

describe('too many calls are refused (point 11)', () => {
  it('signing in: a few tries from one address, then a wait', async () => {
    const app = realApp(db, {
      clock,
      signIn,
      limits: {
        signIn: { most: 3, seconds: 600 },
        everyCall: { most: 600, seconds: 60 },
        costly: { most: 40, seconds: 60 },
      },
    });
    for (let i = 0; i < 3; i += 1) {
      expect((await request(app).post('/signin').send({ login: 'x', password: 'y' })).status).toBe(
        401,
      );
    }
    const res = await request(app).post('/signin').send({ login: 'x', password: 'y' });
    expect(no(res).slice(0, 2)).toEqual([429, 'TOO_MANY']);
    expect(res.headers['retry-after']).toBeDefined();
  });

  it('a whole office signing in from one address is not locked out: only wrong tries count (UAT, 20 Dec)', async () => {
    const app = realApp(db, {
      clock,
      signIn,
      limits: {
        signIn: { most: 3, seconds: 600 },
        everyCall: { most: 600, seconds: 60 },
        costly: { most: 40, seconds: 60 },
      },
    });
    // Two people sign in for the first time (each choosing a password), then sign in three times more:
    // eight good sign-ins from one office address, far past a limit of three.
    for (const [person, name] of [
      [PERSON.anand, 'anand-office'],
      [PERSON.drIyer, 'driyer-office'],
    ] as const) {
      const given = (await as(PERSON.msFarah).post('/logins', { userId: person.id, login: name }))
        .body as { temporaryPassword: string };
      const first = await request(app).post('/signin/first').send({
        login: name,
        password: given.temporaryPassword,
        newPassword: 'monsoon over the godavari',
      });
      expect(first.status).toBe(200);
      for (let i = 0; i < 3; i += 1) {
        const again = await request(app)
          .post('/signin')
          .send({ login: name, password: 'monsoon over the godavari' });
        expect(again.status).toBe(200);
      }
    }
    // Wrong tries still count, and the fourth wrong one waits.
    for (let i = 0; i < 3; i += 1) {
      expect((await request(app).post('/signin').send({ login: 'x', password: 'y' })).status).toBe(
        401,
      );
    }
    expect(
      no(await request(app).post('/signin').send({ login: 'x', password: 'y' })).slice(0, 2),
    ).toEqual([429, 'TOO_MANY']);
  });

  it('one person: every call, and the costly ones more tightly; another person is not held up', async () => {
    const app = realApp(db, {
      clock,
      limits: {
        signIn: { most: 20, seconds: 600 },
        everyCall: { most: 5, seconds: 60 },
        costly: { most: 2, seconds: 60 },
      },
    });
    const babu = withPass(passFor(PERSON.babu, clock.now()), app);
    const anand = withPass(passFor(PERSON.anand, clock.now()), app);
    const pdf = () => babu.get(`/documents/${paperId}/pdf`);
    expect((await pdf()).status).not.toBe(429);
    expect((await pdf()).status).not.toBe(429);
    expect(no(await pdf()).slice(0, 2)).toEqual([429, 'TOO_MANY']);
    for (let i = 0; i < 2; i += 1) expect((await babu.get('/me')).status).toBe(200);
    expect((await babu.get('/me')).status).toBe(429);
    expect((await anand.get('/me')).status).toBe(200);
  });

  it('the editor’s saves, which may carry 30 MB of pictures, count as costly (16 Dec audit)', () => {
    expect(COSTLY.test('/documents/0a000000-0000-4000-8000-000000000001/editable')).toBe(true);
    expect(COSTLY.test('/inbox/written')).toBe(true);
    // An ordinary small save is not held to the tighter limit.
    expect(COSTLY.test('/documents/0a000000-0000-4000-8000-000000000001/tags')).toBe(false);
    expect(COSTLY.test('/inbox')).toBe(false);
  });

  it('reads the caller’s address only through the proxies the server is told of', () => {
    expect(proxiesFrom(undefined, 'production')).toBe(1);
    expect(proxiesFrom('2', 'production')).toBe(2);
    expect(proxiesFrom('9', 'production')).toBe(1);
    expect(proxiesFrom(undefined, 'development')).toBe(0);
  });
});

describe('the AI budget (point 12)', () => {
  const useClaude = () => {
    vi.stubEnv('AI_PROVIDER', 'claude');
    vi.stubEnv('AI_API_KEY', 'made-up-key');
    vi.stubGlobal('fetch', () =>
      Promise.resolve(
        new Response(JSON.stringify({ content: [{ type: 'text', text: 'An answer.' }] }), {
          status: 200,
        }),
      ),
    );
  };
  const ask = (person: Person) =>
    as(person).post(`/documents/${paperId}/ask`, {
      question: 'What is the rent?',
      research: 'paper',
    });

  it('one person may use the AI only so many times a day; another person still may', async () => {
    await as(PERSON.msFarah).put('/settings/ai.daily_per_person', { value: 2 });
    later();
    useClaude();
    expect((await ask(PERSON.drIyer)).status).toBe(200);
    expect((await ask(PERSON.drIyer)).status).toBe(200);
    const third = no(await ask(PERSON.drIyer));
    expect(third.slice(0, 2)).toEqual([429, 'AI_DAILY_LIMIT']);
    expect(third[2]).toMatch(/2 times today/);
    expect((await ask(PERSON.anand)).status).toBe(200);
    // The next day in India, it opens again.
    clock.set(new Date(clock.now().getTime() + 24 * 3600_000));
    expect((await ask(PERSON.drIyer)).status).toBe(200);
  });

  it('the whole office may use it only so many times a month', async () => {
    await as(PERSON.msFarah).put('/settings/ai.daily_per_person', { value: 150 });
    await as(PERSON.msFarah).put('/settings/ai.monthly_office', { value: 5 });
    later();
    useClaude();
    expect((await ask(PERSON.anand)).status).toBe(200);
    expect(no(await ask(PERSON.anand)).slice(0, 2)).toEqual([429, 'AI_MONTHLY_LIMIT']);
  });

  it('a use the AI refused is not counted', async () => {
    await as(PERSON.msFarah).put('/settings/ai.monthly_office', { value: 4000 });
    later();
    useClaude();
    const before = await admin
      .withSchema('office')
      .table('ai_uses')
      .count<{ n: string }[]>('id as n');
    expect(
      no(
        await as(PERSON.babu).post(`/documents/${paperId}/ask`, {
          question: 'What is the rent?',
          research: 'paper',
          model: 'someone-elses-model',
        }),
      )[0],
    ).toBe(400);
    const after = await admin
      .withSchema('office')
      .table('ai_uses')
      .count<{ n: string }[]>('id as n');
    expect(after[0]?.n).toBe(before[0]?.n);
  });
});
