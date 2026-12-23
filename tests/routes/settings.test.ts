import type { Knex } from 'knex';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PERSON } from '../../src/db/seeds/people-and-structure';
import { resetDatabase } from '../../src/db/setup';
import { adminOfTestDb, appOfTestDb } from '../db/support';
import { no, office } from '../support/office';
import { clockAt } from '../support/passes';

/** The office's settings on a screen (law 10): only the admin changes them, and each change is history. */
let admin: Knex;
let db: Knex;
type Person = Parameters<ReturnType<typeof office>['as']>[0];
const clock = clockAt();
const as = (person: Person) => office(db, { clock }).as(person, clock.now());
const later = () => clock.set(new Date(clock.now().getTime() + 60_000));
type Rows = { rows: { key: string; value: unknown; usual: unknown; set: boolean; kind: string }[] };

beforeAll(async () => {
  admin = adminOfTestDb();
  db = appOfTestDb();
  await resetDatabase(admin);
});
afterAll(async () => {
  await Promise.all([admin.destroy(), db.destroy()]);
});

describe('the office settings', () => {
  it('lists every setting with its value now and its usual value', async () => {
    const res = await as(PERSON.msFarah).get('/settings');
    expect(res.status).toBe(200);
    const rows = (res.body as Rows).rows;
    expect(rows.map((r) => r.key)).toEqual([
      'edit.visit_hours',
      'ai.confidential',
      'ai.web_with_paper',
      'ai.web_searches',
      'ai.deep_searches',
      'signin.reset_minutes',
      'signin.first_password_days',
      'mail.most_mb',
      'share.reasons',
      'ai.most_level',
      'ai.daily_per_person',
      'ai.monthly_office',
      'voice.most_minutes',
      'assistant.monthly_rupees',
      'ai.rupees_per_dollar',
      'files.read_seconds',
    ]);
    expect(rows.find((r) => r.key === 'ai.confidential')).toMatchObject({
      value: false,
      usual: false,
      set: false,
      kind: 'yes-no',
    });
  });

  it('is the admin’s alone: staff and the Chairman are refused', async () => {
    expect(no(await as(PERSON.babu).get('/settings'))[0]).toBe(403);
    expect(no(await as(PERSON.drIyer).put('/settings/mail.most_mb', { value: 5 }))[0]).toBe(403);
  });

  it('a change holds from now, is written in the history, and the rule follows it', async () => {
    later();
    expect((await as(PERSON.msFarah).put('/settings/mail.most_mb', { value: 5 })).status).toBe(200);
    later();
    const rows = ((await as(PERSON.msFarah).get('/settings')).body as Rows).rows;
    expect(rows.find((r) => r.key === 'mail.most_mb')).toMatchObject({ value: 5, set: true });
    const history = (await as(PERSON.msFarah).get('/history')).body as { rows: unknown[] };
    expect(JSON.stringify(history.rows)).toContain('mail.most_mb');
  });

  it('refuses a value the setting does not take, and a setting that does not exist', async () => {
    expect(
      no(await as(PERSON.msFarah).put('/settings/mail.most_mb', { value: 500 })).slice(0, 2),
    ).toEqual([400, 'NOT_ALLOWED_VALUE']);
    expect(no(await as(PERSON.msFarah).put('/settings/ai.confidential', { value: 3 }))[0]).toBe(
      400,
    );
    expect(no(await as(PERSON.msFarah).put('/settings/nothing.here', { value: 1 }))[0]).toBe(404);
  });
});
