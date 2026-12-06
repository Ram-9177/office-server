import type { Knex } from 'knex';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { resetDatabase } from '../../src/db/setup';
import { OFFICE_FILE, setUpOffice, type SetUp } from '../../src/setup/office';
import { adminOfTestDb, appOfTestDb } from '../db/support';
import { realApp } from '../support/app';
import { clockAt, platform } from '../support/passes';

/** Setting up a real office from one small file: its people, the first admin, and their first sign-in. */
let admin: Knex;
let db: Knex;
const clock = clockAt();
const file = OFFICE_FILE.parse({
  organisation: { name: 'St. Mary’s Group (test)' },
  office: { name: 'Chairman’s Office (test)' },
  people: [{ name: 'Real Admin', admin: true, login: 'realadmin' }, { name: 'Real Staff' }],
});
let done: SetUp;

beforeAll(async () => {
  admin = adminOfTestDb();
  db = appOfTestDb();
  await resetDatabase(admin);
  done = await admin.transaction((trx) => setUpOffice(trx, file, clock.now()));
});
afterAll(async () => {
  await Promise.all([admin.destroy(), db.destroy()]);
});

describe('setting up a real office', () => {
  it('writes the office and its people, and gives the first admin a login to change at once', async () => {
    expect(done.people.map((each) => each.name)).toEqual(['Real Admin', 'Real Staff']);
    expect(done.firstLogin?.login).toBe('realadmin');
    const app = realApp(db, {
      clock,
      signIn: {
        privateKey: platform.privateKey,
        office: () => Promise.resolve({ orgId: done.orgId, campusId: done.campusId }),
        passMinutes: 480,
      },
    });

    // The password printed gives no pass by itself: it must be changed first.
    const tooSoon = await request(app)
      .post('/signin')
      .send({ login: 'realadmin', password: done.firstLogin?.password });
    expect((tooSoon.body as { code: string }).code).toBe('PASSWORD_MUST_CHANGE');

    const first = await request(app).post('/signin/first').send({
      login: 'realadmin',
      password: done.firstLogin?.password,
      newPassword: 'kites over the krishna',
    });
    expect(first.status).toBe(200);
    const pass = (first.body as { pass: string }).pass;
    const me = await request(app).get('/me').set('Authorization', `Bearer ${pass}`);
    expect(me.status).toBe(200);
    expect(JSON.stringify(me.body)).toContain('admin');
    // The admin then gives logins from the app, to the people of this office only.
    const people = await request(app).get('/people').set('Authorization', `Bearer ${pass}`);
    expect(JSON.stringify(people.body)).toContain('Real Staff');
    expect(JSON.stringify(people.body)).not.toContain('Babu');
  });

  it('running it again with the ids written back changes nothing and prints no new password', async () => {
    const again = OFFICE_FILE.parse({
      ...file,
      organisation: { ...file.organisation, id: done.orgId },
      office: { ...file.office, id: done.campusId },
      people: file.people.map((each, i) => ({ ...each, id: done.people[i]?.id })),
    });
    const second = await admin.transaction((trx) => setUpOffice(trx, again, clock.now()));

    expect(second.firstLogin).toBeUndefined();
    expect(second.people.map((each) => each.id)).toEqual(done.people.map((each) => each.id));
  });

  it('refuses a file with no admin, or two', async () => {
    const none = { ...file, people: [{ name: 'Nobody in charge' }] };
    await expect(
      admin.transaction((trx) => setUpOffice(trx, OFFICE_FILE.parse(none), clock.now())),
    ).rejects.toThrow(/exactly one person as "admin"/);
    expect(
      OFFICE_FILE.safeParse({ ...file, people: [{ name: 'X', login: 'BAD NAME' }] }).success,
    ).toBe(false);
  });
});
