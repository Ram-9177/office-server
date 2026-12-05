import type { Knex } from 'knex';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { inScope } from '../../src/db/scope';
import { resetDatabase } from '../../src/db/setup';
import { Secret } from '../../src/secret';
import { instanceReader } from '../../src/setup/instance';
import { adminOfTestDb, appOfTestDb } from '../db/support';
import { realApp } from '../support/app';
import { clockAt, platform } from '../support/passes';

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

const clock = clockAt();
const TOKEN = 'made-up-setup-token-0123456789abcdef0123456789';
const app = (token: string | null = TOKEN) => {
  const instance = instanceReader(db);
  return realApp(db, {
    clock,
    setup: { db, clock, instance, ...(token === null ? {} : { token: new Secret(token) }) },
    signIn: { privateKey: platform.privateKey, office: instance, passMinutes: 480 },
  });
};
const office = {
  organisation: { name: 'Made-up Group' },
  office: { name: 'Made-up Chairman’s Office' },
  admin: { name: 'Made-up Admin', login: 'MadeUp.Admin', password: 'a long password, made up' },
};

describe('the first-visit setup page (Batch 16)', () => {
  it('says the office is not set up, and the sign-in says so too, without a crash', async () => {
    expect((await request(app()).get('/setup')).body).toEqual({ setUp: false, officeName: null });
    const signIn = await request(app()).post('/signin').send({ login: 'x', password: 'y' });
    expect([signIn.status, (signIn.body as { code: string }).code]).toEqual([503, 'NOT_SET_UP']);
  });

  it('refuses a wrong setup link, and a server that was given no setup token', async () => {
    const wrong = await request(app())
      .post('/setup')
      .send({ ...office, token: 'not-the-token' });
    expect([wrong.status, (wrong.body as { code: string }).code]).toEqual([
      403,
      'WRONG_SETUP_LINK',
    ]);
    const none = await request(app(null))
      .post('/setup')
      .send({ ...office, token: TOKEN });
    expect(none.status).toBe(403);
  });

  it('refuses a weak password, and writes nothing', async () => {
    const weak = await request(app())
      .post('/setup')
      .send({ ...office, token: TOKEN, admin: { ...office.admin, password: 'short' } });
    expect([weak.status, (weak.body as { code: string }).code]).toEqual([400, 'WEAK_PASSWORD']);
    expect((await request(app()).get('/setup')).body).toMatchObject({ setUp: false });
  });

  it('sets up the office once; the admin signs in at once with the password chosen there', async () => {
    const done = await request(app())
      .post('/setup')
      .send({ ...office, token: TOKEN });
    expect(done.status).toBe(201);
    expect(done.body).toEqual({ officeName: 'Made-up Chairman’s Office', login: 'madeup.admin' });
    expect(JSON.stringify(done.body)).not.toContain(office.admin.password);

    expect((await request(app()).get('/setup')).body).toEqual({
      setUp: true,
      officeName: 'Made-up Chairman’s Office',
    });
    const signIn = await request(app())
      .post('/signin')
      .send({ login: 'madeup.admin', password: office.admin.password });
    expect(signIn.status).toBe(200);

    // The act is in the office's history, and the password is nowhere in it.
    const which = await admin.raw<{ rows: { org_id: string; campus_id: string }[] }>(
      'select org_id, campus_id from office.instance',
    );
    const ids = which.rows[0];
    if (ids === undefined) throw new Error('No office was written.');
    const history = await inScope(
      admin,
      { orgId: ids.org_id, campusId: ids.campus_id, campusScope: 'SINGLE', allowedCampuses: [] },
      (tx) =>
        tx
          .withSchema('office')
          .table('history')
          .where({ record_type: 'office' })
          .select('change', 'act'),
    );
    expect(history).toHaveLength(1);
    expect(JSON.stringify(history)).toContain('Made-up Admin');
    expect(JSON.stringify(history)).not.toContain(office.admin.password);
  });

  it('refuses a second setup, even with the right link, and changes nothing', async () => {
    const again = await request(app())
      .post('/setup')
      .send({ ...office, token: TOKEN, office: { name: 'Someone else’s office' } });
    expect([again.status, (again.body as { code: string }).code]).toEqual([409, 'ALREADY_SET_UP']);
    const rows = await admin.raw<{ rows: { office_name: string }[] }>(
      'select office_name from office.instance',
    );
    expect(rows.rows).toEqual([{ office_name: 'Made-up Chairman’s Office' }]);
  });

  it('the API login can never change or remove which office this is', async () => {
    await expect(db.raw(`update office.instance set office_name = 'x'`)).rejects.toThrow(
      /permission denied/,
    );
    await expect(db.raw('delete from office.instance')).rejects.toThrow(/permission denied/);
  });
});
