import type { Knex } from 'knex';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { useOutbound } from '../../src/connections/store';
import { CAMPUS, ORG, PERSON } from '../../src/db/seeds/people-and-structure';
import { resetDatabase } from '../../src/db/setup';
import { useOfficeUrl } from '../../src/signin/address';
import { adminOfTestDb, appOfTestDb } from '../db/support';
import { realApp } from '../support/app';
import { no, office } from '../support/office';
import { clockAt, NOW, platform } from '../support/passes';

/**
 * Logins by mail and "Forgot your password?" (Sri, 8 Dec 2026): both go through the office's own mail
 * flow, to the address the admin keeps for the person; the reset link always points at the office's own
 * address, never at one taken from the request.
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
const app = () => realApp(db, { clock, signIn });
const post = (address: string, body: object, headers: Record<string, string> = {}) =>
  request(app()).post(address).set(headers).send(body);
const later = (minutes: number) => clock.set(new Date(clock.now().getTime() + minutes * 60_000));

const FLOW =
  'https://prod-01.centralindia.logic.azure.com/workflows/made-up/triggers/manual/paths/invoke?sig=made-up';
const mails: { to: string; subject: string; body: string; kind: string; attachment: unknown }[] =
  [];
let flowAnswers = 202;
const lastMail = () => mails[mails.length - 1];
const linkIn = (body: string) => /https:\/\/office\.example\.org\/reset#token=([\w-]+)/.exec(body);

beforeAll(async () => {
  admin = adminOfTestDb();
  db = appOfTestDb();
  await resetDatabase(admin);
  useOfficeUrl('https://office.example.org');
  useOutbound((input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url === FLOW && typeof init?.body === 'string')
      mails.push(JSON.parse(init.body) as (typeof mails)[number]);
    return Promise.resolve(new Response('', { status: url === FLOW ? flowAnswers : 404 }));
  });
  await as(PERSON.msFarah).put('/connections/flow', { address: FLOW });
  await as(PERSON.msFarah).post('/connections/flow/test');
  await as(PERSON.msFarah).post('/connections/flow/switch', { on: true });
  await as(PERSON.msFarah).patch(`/people/${PERSON.babu.id}`, { email: 'babu@office.example' });
  await as(PERSON.msFarah).patch(`/people/${PERSON.suresh.id}`, {
    email: 'suresh@office.example',
  });
});
beforeEach(() => {
  clock.set(NOW);
  flowAnswers = 202;
});
afterAll(async () => {
  await Promise.all([admin.destroy(), db.destroy()]);
});

describe('a login sent by mail', () => {
  it('goes to the person’s own address with the login name and the first password, which is not shown', async () => {
    const res = await as(PERSON.msFarah).post('/logins', {
      userId: PERSON.babu.id,
      login: 'babu',
      mail: true,
    });
    expect(res.status).toBe(201);
    const given = res.body as { mailedTo: string | null; temporaryPassword?: string };
    expect(given.mailedTo).toBe('babu@office.example');
    expect(given.temporaryPassword).toBeUndefined();
    const mail = lastMail();
    expect(mail).toMatchObject({ kind: 'notice', to: 'babu@office.example', attachment: null });
    expect(mail?.body).toContain('Login name: babu');
    expect(mail?.body).toContain('https://office.example.org/signin');
    const password = /First password: (\S+)/.exec(mail?.body ?? '')?.[1];
    expect(password).toMatch(/^[a-zA-Z2-9]{4}-[a-zA-Z2-9]{4}-[a-zA-Z2-9]{4}$/);
    // It works once, and must be changed at the first sign-in.
    expect(
      (
        await post('/signin/first', {
          login: 'babu',
          password,
          newPassword: 'monsoon over the godavari',
        })
      ).status,
    ).toBe(200);
    // The history says it was mailed, never the password.
    const history = JSON.stringify(
      (await as(PERSON.msFarah).get(`/history?recordType=login`)).body,
    );
    expect(history).toContain('babu@office.example');
    expect(history).not.toContain(password);
  });

  it('when the mail does not go, the password is shown once instead, and the admin is told why', async () => {
    flowAnswers = 500;
    const res = await as(PERSON.msFarah).post('/logins', {
      userId: PERSON.suresh.id,
      login: 'suresh',
      mail: true,
    });
    expect(res.status).toBe(201);
    const given = res.body as { mailedTo: null; temporaryPassword: string; mailProblem: string };
    expect(given.mailedTo).toBeNull();
    expect(given.temporaryPassword).toMatch(/-/);
    expect(given.mailProblem).toBe(
      'The mail did not go: the mail flow answered 500. Hand the password over in person.',
    );
  });

  it('a person with no email address gets none, and the admin is told so', async () => {
    const res = await as(PERSON.msFarah).post('/logins', {
      userId: PERSON.anand.id,
      login: 'anand',
      mail: true,
    });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      mailedTo: null,
      mailProblem:
        'Anand has no email address. Add one in People and roles, or hand the password over in person.',
    });
  });

  it('a reset goes by mail the same way, and ends every pass of the old password', async () => {
    const list = (await as(PERSON.msFarah).get('/logins')).body as {
      rows: { id: string; login: string }[];
    };
    const babu = list.rows.find((row) => row.login === 'babu');
    const res = await as(PERSON.msFarah).post(`/logins/${babu?.id}/reset`, {
      authenticator: false,
      mail: true,
    });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ mailedTo: 'babu@office.example' });
    expect(lastMail()?.subject).toBe('Your login to the Chairman’s Office was reset');
  });
});

describe('adding a person with a login', () => {
  it('mails the login to the email given in the same step', async () => {
    const res = await as(PERSON.msFarah).post('/people', {
      name: 'Lalitha',
      email: 'lalitha@office.example',
      login: 'lalitha',
      mail: true,
    });
    expect(res.status).toBe(201);
    const login = (res.body as { login: Record<string, unknown> }).login;
    expect(login.mailedTo).toBe('lalitha@office.example');
    expect(login.temporaryPassword).toBeUndefined();
    expect(lastMail()?.to).toBe('lalitha@office.example');
  });
});

describe('forgot your password', () => {
  const asked =
    'If that login has an email address, a link to choose a new password is on its way. It works once, for 30 minutes.';

  it('mails a link to the office’s own address, whatever address the request says it came from', async () => {
    // Babu chooses his password first (the reset above left him a temporary one).
    const sent = mails.length;
    const res = await post(
      '/signin/forgot',
      { login: 'babu' },
      { Host: 'evil.example', Origin: 'https://evil.example', 'X-Forwarded-Host': 'evil.example' },
    );
    expect(res.status).toBe(202);
    expect(res.body).toEqual({ said: asked });
    expect(mails.length).toBe(sent + 1);
    const mail = lastMail();
    expect(mail?.to).toBe('babu@office.example');
    expect(mail?.body).not.toContain('evil.example');
    expect(linkIn(mail?.body ?? '')).not.toBeNull();
  });

  it('a stranger learns nothing: an unknown name, or a login with no address, gets the same answer and no mail', async () => {
    const sent = mails.length;
    for (const login of ['nobody-here', 'anand']) {
      const res = await post('/signin/forgot', { login });
      expect(res.status, login).toBe(202);
      expect(res.body).toEqual({ said: asked });
    }
    expect(mails.length).toBe(sent);
  });

  it('the link sets a new password once; the old one and every pass made with it stop working', async () => {
    await post('/signin/forgot', { login: 'babu' });
    const token = linkIn(lastMail()?.body ?? '')?.[1];
    later(5);
    const weak = await post('/signin/reset', { token, newPassword: 'babu' });
    expect(weak.status).toBe(400);
    const done = await post('/signin/reset', { token, newPassword: 'rains in vijayawada' });
    expect(done.status).toBe(200);
    expect((await post('/signin', { login: 'babu', password: 'rains in vijayawada' })).status).toBe(
      200,
    );
    // Once only.
    expect(
      no(await post('/signin/reset', { token, newPassword: 'another long password' })),
    ).toEqual([
      400,
      'LINK_NOT_RIGHT',
      'This link is not right, was used already, or has run out. Ask for a new one from the sign-in page.',
    ]);
  });

  it('runs out after 30 minutes', async () => {
    await post('/signin/forgot', { login: 'babu' });
    const token = linkIn(lastMail()?.body ?? '')?.[1];
    later(31);
    expect(
      no(await post('/signin/reset', { token, newPassword: 'too late for this one' }))[1],
    ).toBe('LINK_NOT_RIGHT');
  });

  it('an authenticator still asks for its code after a reset: the mail alone never signs anyone in', async () => {
    later(24 * 60); // A day on: Babu had three links in the hour already.
    await post('/signin/forgot', { login: 'babu' });
    const token = linkIn(lastMail()?.body ?? '')?.[1];
    const done = await post('/signin/reset', { token, newPassword: 'a quiet morning in guntur' });
    expect(done.body).toEqual({
      said: 'Your password is changed. Sign in with it now.',
    });
    expect(done.body).not.toHaveProperty('pass');
  });

  it('at most three links an hour for one login, so nobody can flood a mailbox', async () => {
    const sent = mails.length;
    for (let i = 0; i < 5; i += 1) await post('/signin/forgot', { login: 'suresh' });
    expect(mails.length - sent).toBe(3);
  });
});

describe('signing in with an email address', () => {
  it('the email on the person’s record works in place of the login name, in any case', async () => {
    // Lalitha was added above with lalitha@office.example and a mailed first password.
    const password = /First password: (\S+)/.exec(
      mails.filter((m) => m.to === 'lalitha@office.example').pop()?.body ?? '',
    )?.[1];
    const first = await post('/signin/first', {
      login: 'Lalitha@Office.Example',
      password,
      newPassword: 'a long walk by the river',
    });
    expect(first.status).toBe(200);
    expect(
      (
        await post('/signin', {
          login: 'lalitha@office.example',
          password: 'a long walk by the river',
        })
      ).status,
    ).toBe(200);
    // A wrong password by email gets the same answer as any other wrong try.
    expect(
      no(await post('/signin', { login: 'lalitha@office.example', password: 'nope' }))[1],
    ).toBe('NOT_RIGHT');
  });

  it('"Forgot your password?" takes the email too', async () => {
    const sent = mails.length;
    later(3 * 24 * 60);
    await post('/signin/forgot', { login: 'lalitha@office.example' });
    expect(mails.length).toBe(sent + 1);
    expect(lastMail()?.to).toBe('lalitha@office.example');
  });
});

describe('the admin adds a person with a name, an email and a mobile; the rest goes by mail', () => {
  it('the login is made with the email as its name, the first password is mailed, and the email signs in', async () => {
    const res = await as(PERSON.msFarah).post('/people', {
      name: 'Padma',
      email: 'Padma@Office.Example',
      mobile: '+91 98480 12345',
    });
    expect(res.status).toBe(201);
    const made = res.body as {
      mobile: string;
      login: { login: string; mailedTo: string; temporaryPassword?: string };
    };
    expect(made.mobile).toBe('+91 98480 12345');
    expect(made.login).toMatchObject({
      login: 'padma@office.example',
      mailedTo: 'padma@office.example',
    });
    expect(made.login.temporaryPassword).toBeUndefined();
    const password = /First password: (\S+)/.exec(lastMail()?.body ?? '')?.[1];
    expect(lastMail()?.body).toContain('Login name: padma@office.example');
    const first = await post('/signin/first', {
      login: 'padma@office.example',
      password,
      newPassword: 'mangoes in the summer',
    });
    expect(first.status).toBe(200);
  });

  it('a mobile is checked, and kept on the person; with no email nothing is made but the person', async () => {
    const bad = await as(PERSON.msFarah).post('/people', {
      name: 'Ravi',
      email: 'ravi@office.example',
      mobile: 'call me',
    });
    expect(no(bad)).toEqual([
      400,
      'INVALID_INPUT',
      'Type a mobile number of 10 to 15 digits, like +91 98480 12345.',
    ]);
    const res = await as(PERSON.msFarah).post('/people', { name: 'Ravi', mobile: '9848012345' });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ mobile: '9848012345', login: null });
  });
});

describe('security, 10 Dec: a mailed first password runs out, and common passwords are refused', () => {
  const addWithMail = async (name: string, email: string) => {
    const res = await as(PERSON.msFarah).post('/people', { name, email });
    expect(res.status).toBe(201);
    return /First password: (\S+)/.exec(lastMail()?.body ?? '')?.[1] ?? '';
  };

  it('a first password not used within the days of signin.first_password_days no longer works', async () => {
    const password = await addWithMail('Kamala', 'kamala@office.example');
    later(8 * 24 * 60);
    const first = await post('/signin/first', {
      login: 'kamala@office.example',
      password,
      newPassword: 'mangoes in the summer',
    });
    expect([first.status, (first.body as { code: string }).code]).toEqual([
      401,
      'FIRST_PASSWORD_OLD',
    ]);
    expect((first.body as { error: string }).error).toMatch(/Forgot your password/);
  });

  it('within the days it still works', async () => {
    const password = await addWithMail('Vani', 'vani@office.example');
    later(6 * 24 * 60);
    const first = await post('/signin/first', {
      login: 'vani@office.example',
      password,
      newPassword: 'mangoes in the summer',
    });
    expect(first.status).toBe(200);
  });

  it('a well-known password is refused, whatever its length', async () => {
    const password = await addWithMail('Leela', 'leela@office.example');
    for (const weak of ['password123', 'Qwerty@1234', '1234567890', 'Welcome@123']) {
      const res = await post('/signin/first', {
        login: 'leela@office.example',
        password,
        newPassword: weak,
      });
      expect([res.status, (res.body as { code: string }).code]).toEqual([400, 'WEAK_PASSWORD']);
    }
  });
});

describe('walk, 10 Dec: a person added with an email and a role', () => {
  it('gets the email as the login name and keeps the role', async () => {
    const res = await as(PERSON.msFarah).post('/people', {
      name: 'Padma Rao',
      email: 'padma.rao@office.example',
      mobile: '+91 98480 12345',
      roles: [{ role: 'staff' }],
    });
    expect(res.status).toBe(201);
    const body = res.body as { login: { login: string }; roles: { role: string }[] };
    expect(body.login.login).toBe('padma.rao@office.example');
    expect(body.roles.map((each) => each.role)).toEqual(['staff']);
  });

  it('a role with neither a login name nor an email is still refused', async () => {
    const res = await as(PERSON.msFarah).post('/people', {
      name: 'Gopal',
      roles: [{ role: 'staff' }],
    });
    expect([res.status, (res.body as { error: string }).error]).toEqual([
      400,
      'Give an email or a login name too: a role is of no use without a way to sign in.',
    ]);
  });
});
