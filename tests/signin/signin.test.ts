import type { Knex } from 'knex';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { CAMPUS, ORG, PERSON } from '../../src/db/seeds/people-and-structure';
import { resetDatabase } from '../../src/db/setup';
import { codeAt, stepOf } from '../../src/signin/secrets';
import { adminOfTestDb, appOfTestDb } from '../db/support';
import { realApp } from '../support/app';
import { no, office } from '../support/office';
import { clockAt, NOW, platform } from '../support/passes';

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
const app = () => realApp(db, { clock, signIn });
const post = (address: string, body: object) => request(app()).post(address).send(body);
const withPass = (pass: string) => ({
  get: (address: string) => request(app()).get(address).set('Authorization', `Bearer ${pass}`),
  post: (address: string, body: object = {}) =>
    request(app()).post(address).set('Authorization', `Bearer ${pass}`).send(body),
});

interface Given {
  id: string;
  login: string;
  temporaryPassword: string;
  mustChange: boolean;
  authenticator: string;
  locked: boolean;
  off: boolean;
}
const WRONG = [
  401,
  'NOT_RIGHT',
  'That login name, password or code is not right. After five wrong tries in a row, the login rests for fifteen minutes.',
];

/** The admin gives a login; its owner signs in with the password given and chooses their own. */
async function loginFor(person: Person, name: string, chosen = 'monsoon over the godavari') {
  const given = (await as(PERSON.msFarah).post('/logins', { userId: person.id, login: name }))
    .body as Given;
  const first = await post('/signin/first', {
    login: name,
    password: given.temporaryPassword,
    newPassword: chosen,
  });
  if (first.status !== 200) throw new Error(JSON.stringify(first.body));
  return { ...given, pass: (first.body as { pass: string }).pass };
}

beforeAll(async () => {
  admin = adminOfTestDb();
  db = appOfTestDb();
  await resetDatabase(admin);
});
beforeEach(() => clock.set(NOW));
afterAll(async () => {
  await Promise.all([admin.destroy(), db.destroy()]);
});

describe('the admin gives a login', () => {
  it('with a password to start with, shown once, and never kept or written in the history', async () => {
    const res = await as(PERSON.msFarah).post('/logins', {
      userId: PERSON.babu.id,
      login: ' Babu ',
    });

    expect(res.status).toBe(201);
    const given = res.body as Given;
    expect(given).toMatchObject({
      login: 'babu',
      mustChange: true,
      authenticator: 'off',
      locked: false,
    });
    expect(given.temporaryPassword).toMatch(/^[a-zA-Z2-9]{4}-[a-zA-Z2-9]{4}-[a-zA-Z2-9]{4}$/);
    const list = JSON.stringify((await as(PERSON.msFarah).get('/logins')).body);
    expect(list).toContain('"login":"babu"');
    expect(list).not.toContain(given.temporaryPassword);
    expect(list).not.toContain('scrypt');
    const history = JSON.stringify(
      (await as(PERSON.msFarah).get(`/history?recordId=${given.id}`)).body,
    );
    expect(history).toContain('babu');
    expect(history).not.toContain(given.temporaryPassword);
  });

  it('one login per person, one person per name; nobody else gives logins', async () => {
    expect(
      no(await as(PERSON.msFarah).post('/logins', { userId: PERSON.babu.id, login: 'babu2' }))[1],
    ).toBe('HAS_A_LOGIN');
    expect(
      no(await as(PERSON.msFarah).post('/logins', { userId: PERSON.suresh.id, login: 'babu' })),
    ).toEqual([409, 'NAME_TAKEN', 'The login name "babu" is taken. Pick another.']);
    expect(
      (await as(PERSON.msFarah).post('/logins', { userId: PERSON.suresh.id, login: 'a b' })).status,
    ).toBe(400);
    expect(
      (await as(PERSON.anand).post('/logins', { userId: PERSON.suresh.id, login: 'suresh' }))
        .status,
    ).toBe(403);
    expect((await as(PERSON.anand).get('/logins')).status).toBe(403);
    expect(
      no(await as(PERSON.msFarah).post('/logins', { userId: PERSON.ravi.id, login: 'ravi' }))[0],
    ).toBe(404);
  });
});

describe('signing in', () => {
  it('a password given to start with gives no pass: it must be changed in the same step', async () => {
    const given = (
      await as(PERSON.msFarah).post('/logins', { userId: PERSON.suresh.id, login: 'suresh' })
    ).body as Given;

    expect(
      no(await post('/signin', { login: 'suresh', password: given.temporaryPassword })),
    ).toEqual([
      409,
      'PASSWORD_MUST_CHANGE',
      'This password was given to you to start with. Choose your own password now.',
    ]);
    expect(
      no(
        await post('/signin/first', {
          login: 'suresh',
          password: given.temporaryPassword,
          newPassword: 'short',
        }),
      ),
    ).toEqual([400, 'WEAK_PASSWORD', 'Make the new password at least 10 letters long.']);
    const first = await post('/signin/first', {
      login: 'SURESH',
      password: given.temporaryPassword,
      newPassword: 'monsoon over the godavari',
    });

    expect(first.status).toBe(200);
    const { pass, expiresAt } = first.body as { pass: string; expiresAt: string };
    expect(expiresAt).toBe(new Date(NOW.getTime() + 480 * 60_000).toISOString());
    // The pass works like any other: the person is who they are, with their roles.
    const me = await withPass(pass).get('/me');
    expect(me.status).toBe(200);
    expect((me.body as { person: { id: string } }).person.id).toBe(PERSON.suresh.id);
    // The password given no longer works; the one chosen does.
    expect(
      no(await post('/signin', { login: 'suresh', password: given.temporaryPassword })),
    ).toEqual(WRONG);
    expect(
      (await post('/signin', { login: 'suresh', password: 'monsoon over the godavari' })).status,
    ).toBe(200);
  });

  it('a stranger learns nothing: no such name and a wrong password get the same answer', async () => {
    expect(no(await post('/signin', { login: 'nobody', password: 'anything at all' }))).toEqual(
      WRONG,
    );
    expect(no(await post('/signin', { login: 'suresh', password: 'not the password' }))).toEqual(
      WRONG,
    );
    expect((await post('/signin', { login: 'suresh' })).status).toBe(400);
    expect((await post('/signin', { login: 'suresh', password: 'x', extra: 1 })).status).toBe(400);
  });

  it('after five wrong tries in a row the login rests for fifteen minutes, even with the right password', async () => {
    await loginFor(PERSON.mohan, 'mohan');
    for (let i = 0; i < 5; i += 1) {
      expect(no(await post('/signin', { login: 'mohan', password: `guess ${i}` }))).toEqual(WRONG);
    }
    expect(
      no(await post('/signin', { login: 'mohan', password: 'monsoon over the godavari' })),
    ).toEqual(WRONG);
    const listed = (await as(PERSON.msFarah).get('/logins')).body as { rows: Given[] };
    expect(listed.rows.find((each) => each.login === 'mohan')?.locked).toBe(true);

    clock.set(new Date(NOW.getTime() + 16 * 60_000));
    // After the rest the count starts again: four more wrong tries do not make it rest again.
    for (let i = 0; i < 4; i += 1)
      await post('/signin', { login: 'mohan', password: `again ${i}` });
    expect(
      (await post('/signin', { login: 'mohan', password: 'monsoon over the godavari' })).status,
    ).toBe(200);
  });

  it('a right try clears the wrong ones before it', async () => {
    // One wrong try was made above; three more make four, one short of resting.
    for (let i = 0; i < 3; i += 1)
      await post('/signin', { login: 'suresh', password: `guess ${i}` });
    expect(
      (await post('/signin', { login: 'suresh', password: 'monsoon over the godavari' })).status,
    ).toBe(200);
    for (let i = 0; i < 4; i += 1)
      await post('/signin', { login: 'suresh', password: `guess ${i}` });
    expect(
      (await post('/signin', { login: 'suresh', password: 'monsoon over the godavari' })).status,
    ).toBe(200);
  });

  it('every try is written down, right or wrong, and the list only grows', async () => {
    const tries = await db.transaction(async (tx) => {
      await tx.raw(
        `select set_config('app.org_id', ?, true), set_config('app.campus_id', ?, true), set_config('app.campus_scope', 'SINGLE', true)`,
        [ORG.a, CAMPUS.aMain.id],
      );
      return tx
        .withSchema('office')
        .table('sign_ins')
        .select<{ ok: boolean; reason: string }[]>('ok', 'reason');
    });
    const reasons = new Set(tries.map((each) => each.reason));
    for (const reason of [
      'signed_in',
      'password_changed',
      'unknown',
      'wrong_password',
      'locked',
      'must_change',
    ]) {
      expect(reasons, reason).toContain(reason);
    }
    expect(JSON.stringify(tries)).not.toContain('godavari');
    await expect(db.withSchema('office').table('sign_ins').delete()).rejects.toThrow(
      /permission denied/,
    );
    await expect(
      db.withSchema('office').table('logins').update({ login: 'someone' }),
    ).rejects.toThrow(/permission denied/);
  });

  it('a pass from this sign-in is for this office only, and lasts a working day', async () => {
    const res = await post('/signin', { login: 'suresh', password: 'monsoon over the godavari' });
    const pass = (res.body as { pass: string }).pass;

    clock.set(new Date(NOW.getTime() + 479 * 60_000));
    expect((await withPass(pass).get('/me')).status).toBe(200);
    clock.set(new Date(NOW.getTime() + 481 * 60_000));
    expect((await withPass(pass).get('/me')).status).toBe(401);
  });
});

describe('the authenticator app', () => {
  it('is set up by its owner with a code from the app, and is then asked for at every sign-in', async () => {
    const { pass } = await loginFor(PERSON.anand, 'anand');
    const started = await withPass(pass).post('/me/authenticator');
    const { key, uri, qrSvg } = started.body as { key: string; uri: string; qrSvg: string };
    expect(key).toMatch(/^[A-Z2-7]{32}$/);
    expect(qrSvg).toContain('<svg');
    expect(uri).toBe(
      `otpauth://totp/Chairman's%20Office%3Aanand?secret=${key}&issuer=Chairman's%20Office&algorithm=SHA1&digits=6&period=30`,
    );
    expect(no(await withPass(pass).post('/me/authenticator/confirm', { code: '000000' }))[1]).toBe(
      'WRONG_CODE',
    );
    expect(
      (await withPass(pass).post('/me/authenticator/confirm', { code: codeAt(key, stepOf(NOW)) }))
        .status,
    ).toBe(200);
    expect((await withPass(pass).get('/me/login')).body).toMatchObject({ authenticator: 'on' });
    expect(JSON.stringify((await as(PERSON.msFarah).get('/logins')).body)).not.toContain(key);

    // Next sign-in: the password alone is not enough.
    clock.set(new Date(NOW.getTime() + 60_000));
    expect(
      no(await post('/signin', { login: 'anand', password: 'monsoon over the godavari' })),
    ).toEqual([401, 'CODE_NEEDED', 'Type the six-digit code your authenticator app shows now.']);
    expect(
      no(
        await post('/signin', {
          login: 'anand',
          password: 'monsoon over the godavari',
          code: '123456',
        }),
      ),
    ).toEqual(WRONG);
    const code = codeAt(key, stepOf(clock.now()));
    expect(
      (await post('/signin', { login: 'anand', password: 'monsoon over the godavari', code }))
        .status,
    ).toBe(200);
    // The same code a second time is refused: a code works once.
    expect(
      no(await post('/signin', { login: 'anand', password: 'monsoon over the godavari', code })),
    ).toEqual(WRONG);
    expect(no(await withPass(pass).post('/me/authenticator'))[1]).toBe('ALREADY_ON');
  });

  it('a lost phone: the admin resets the login and the authenticator; the person sets both up again', async () => {
    const listed = (await as(PERSON.msFarah).get('/logins')).body as { rows: Given[] };
    const anand = listed.rows.find((each) => each.login === 'anand');
    const reset = await as(PERSON.msFarah).post(`/logins/${anand?.id ?? ''}/reset`, {
      authenticator: true,
    });

    expect(reset.status).toBe(200);
    const given = reset.body as Given;
    expect(given).toMatchObject({ mustChange: true, authenticator: 'off' });
    clock.set(new Date(NOW.getTime() + 2 * 60_000));
    expect(
      (
        await post('/signin/first', {
          login: 'anand',
          password: given.temporaryPassword,
          newPassword: 'kites over the krishna',
        })
      ).status,
    ).toBe(200);
  });
});

describe('your own password, and what the admin may not do to their own login', () => {
  it('the owner changes it with the one they have now', async () => {
    const { pass } = await loginFor(PERSON.kiran, 'kiran');

    expect(
      no(
        await withPass(pass).post('/me/password', {
          current: 'wrong',
          next: 'a brand new password',
        }),
      )[1],
    ).toBe('WRONG_PASSWORD');
    expect(
      no(
        await withPass(pass).post('/me/password', {
          current: 'monsoon over the godavari',
          next: 'monsoon over the godavari',
        }),
      ),
    ).toEqual([400, 'WEAK_PASSWORD', 'Choose a password that is not the one you have now.']);
    expect(
      (
        await withPass(pass).post('/me/password', {
          current: 'monsoon over the godavari',
          next: 'a brand new password',
        })
      ).status,
    ).toBe(200);
    expect(
      (await post('/signin', { login: 'kiran', password: 'a brand new password' })).status,
    ).toBe(200);
  });

  it('the admin cannot reset or switch off their own login; another login can be switched off and on', async () => {
    const farah = await loginFor(PERSON.msFarah, 'farah');
    expect(
      no(await as(PERSON.msFarah).post(`/logins/${farah.id}/reset`, { authenticator: false }))[1],
    ).toBe('OWN_LOGIN');
    expect(no(await as(PERSON.msFarah).post(`/logins/${farah.id}/switch`, { on: false }))[1]).toBe(
      'OWN_LOGIN',
    );

    const listed = (await as(PERSON.msFarah).get('/logins')).body as { rows: Given[] };
    const kiran = listed.rows.find((each) => each.login === 'kiran')?.id ?? '';
    expect(
      (await as(PERSON.msFarah).post(`/logins/${kiran}/switch`, { on: false })).body,
    ).toMatchObject({ off: true });
    expect(no(await post('/signin', { login: 'kiran', password: 'a brand new password' }))).toEqual(
      [403, 'LOGIN_OFF', 'This login is switched off. Ask the admin.'],
    );
    // A switched-off login answers a wrong password like any other: nothing is given away.
    expect(no(await post('/signin', { login: 'kiran', password: 'not it at all' }))).toEqual(WRONG);
    await as(PERSON.msFarah).post(`/logins/${kiran}/switch`, { on: true });
    expect(
      (await post('/signin', { login: 'kiran', password: 'a brand new password' })).status,
    ).toBe(200);
  });

  it('someone with no login of their own is told so', async () => {
    expect((await as(PERSON.drIyer).get('/me/login')).body).toEqual({ login: null });
    expect(no(await as(PERSON.drIyer).post('/me/password', { current: 'x', next: 'y' }))[1]).toBe(
      'NO_LOGIN',
    );
  });
});

describe('without the sign-in parts', () => {
  it('there is no sign-in at all', async () => {
    const res = await request(realApp(db, { clock }))
      .post('/signin')
      .send({ login: 'suresh', password: 'x' });
    expect(res.status).toBe(401);
  });
});
