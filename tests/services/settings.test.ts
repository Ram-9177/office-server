import { randomUUID } from 'node:crypto';
import type { Knex } from 'knex';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { Grant } from '../../src/access';
import { inScope } from '../../src/db/scope';
import { CAMPUS, PERSON } from '../../src/db/seeds/people-and-structure';
import { resetDatabase } from '../../src/db/setup';
import { Refusal } from '../../src/http/errors';
import { changeSetting, defineSettings, readSetting } from '../../src/services/settings';
import {
  adminOfTestDb,
  appOfTestDb,
  refusal,
  rows,
  scopeOf,
  superuserOfTestDb,
} from '../db/support';
import { giveRole } from '../support/roles';

const SETTINGS = defineSettings({
  'holding.limit_hours': {
    label: 'How long cooked food may be held',
    value: z.number().positive(),
  },
  'door.mode': { label: 'How stock reaches the office', value: z.enum(['issue', 'auto-issue']) },
});

let admin: Knex;
let app: Knex;
let root: Knex;
let anand: Grant;

beforeAll(async () => {
  admin = adminOfTestDb();
  app = appOfTestDb();
  root = superuserOfTestDb();
  await resetDatabase(admin);
  anand = {
    assignmentId: await giveRole(root, PERSON.anand, 'manager'),
    role: 'manager',
    campusId: CAMPUS.aMain.id,
    businessId: null,
  };
});
afterAll(async () => {
  await Promise.all([admin.destroy(), app.destroy(), root.destroy()]);
});

const at = (time: string) => new Date(`2026-11-11T${time}:00+05:30`);
const campus = { campusId: CAMPUS.aMain.id, businessId: null };
const office = () => ({ campusId: CAMPUS.aMain.id, businessId: randomUUID() });
type Place = typeof campus | ReturnType<typeof office>;

const set = (
  key: 'holding.limit_hours' | 'door.mode',
  place: Place,
  value: unknown,
  from: Date,
  setAt: Date = at('08:00'),
) =>
  inScope(app, scopeOf(PERSON.anand), (tx) =>
    changeSetting(tx, SETTINGS, {
      key,
      place,
      value: value as never,
      effectiveFrom: from,
      orgId: PERSON.anand.orgId,
      setBy: PERSON.anand.id,
      setAt,
      as: anand,
    }),
  );
const read = (key: 'holding.limit_hours' | 'door.mode', place: Place, when: Date) =>
  inScope(app, scopeOf(PERSON.anand), (tx) => readSetting(tx, SETTINGS, key, place, when));

describe('the value of a setting, at a place, at a moment', () => {
  it('is nothing when it was never set there', async () => {
    expect(await read('door.mode', office(), at('09:00'))).toBeUndefined();
  });

  it('is the newest value that has begun by then, and never one that has not begun', async () => {
    const mess = office();
    await set('holding.limit_hours', mess, 6, at('09:00'));
    await set('holding.limit_hours', mess, 4, at('12:00'));

    expect(await read('holding.limit_hours', mess, at('08:59'))).toBeUndefined();
    expect(await read('holding.limit_hours', mess, at('09:00'))).toBe(6);
    expect(await read('holding.limit_hours', mess, at('11:59'))).toBe(6);
    expect(await read('holding.limit_hours', mess, at('12:00'))).toBe(4);
  });

  it("is the office's own when it has one; a value for the whole campus holds for the others", async () => {
    const withOwn = office();
    const without = office();
    await set('door.mode', campus, 'issue', at('08:00'));
    await set('door.mode', withOwn, 'auto-issue', at('08:00'));

    expect(await read('door.mode', withOwn, at('09:00'))).toBe('auto-issue');
    expect(await read('door.mode', without, at('09:00'))).toBe('issue');
    // A newer value for the campus does not push the office's own aside.
    await set('door.mode', campus, 'issue', at('08:30'));
    expect(await read('door.mode', withOwn, at('09:00'))).toBe('auto-issue');
  });

  it('for the campus as a whole, the value of one office does not count', async () => {
    const mess = office();
    await set('holding.limit_hours', mess, 2, at('08:00'));

    // Nothing was ever set for the whole campus under this key, in this file.
    expect(await read('holding.limit_hours', campus, at('09:00'))).toBeUndefined();
  });

  it('is never guessed: a stored value the setting no longer takes stops the work', async () => {
    const mess = office();
    await root
      .withSchema('office')
      .table('setting_values')
      .insert({
        org_id: PERSON.anand.orgId,
        campus_id: mess.campusId,
        business_id: mess.businessId,
        key: 'door.mode',
        value: JSON.stringify('by-hand'),
        effective_from: at('08:00'),
        set_at: at('08:00'),
        set_by: PERSON.anand.id,
        role: 'manager',
        assignment_id: anand.assignmentId,
      });

    expect(await refusal(() => read('door.mode', mess, at('09:00')))).toBe(
      'The stored value of the setting "door.mode" is not of the kind the setting takes.',
    );
  });
});

describe('changing a setting', () => {
  it('gives back the value that held until then, and the new one', async () => {
    const mess = office();

    expect(await set('holding.limit_hours', mess, 6, at('09:00'))).toMatchObject({
      before: undefined,
      after: 6,
    });
    expect(await set('holding.limit_hours', mess, 4, at('10:00'))).toMatchObject({
      before: 6,
      after: 4,
    });
  });

  it('never reaches into the past: a moment that has gone is refused, in plain words', async () => {
    let refused: unknown;
    try {
      await set('holding.limit_hours', office(), 6, at('08:59'), at('09:00'));
    } catch (err) {
      refused = err;
    }

    expect(refused).toBeInstanceOf(Refusal);
    expect((refused as Refusal).message).toBe(
      'A setting can change from now on, not in the past. Give a moment that has not passed.',
    );
    // The very moment it is set is allowed.
    await set('holding.limit_hours', office(), 6, at('09:00'), at('09:00'));
  });

  it('takes only a value of the kind the setting takes', async () => {
    const mess = office();

    expect(await refusal(() => set('door.mode', mess, 'sometimes', at('09:00')))).not.toBe('');
    expect(await refusal(() => set('holding.limit_hours', mess, -1, at('09:00')))).not.toBe('');
    expect(
      await rows(root, 'select key from office.setting_values where business_id = ?', [
        mess.businessId,
      ]),
    ).toEqual([]);
  });
});

describe('the list of settings', () => {
  it('is refused when a key is not lower-case words joined by dots, or a setting has no name to read', () => {
    expect(() =>
      defineSettings({ 'Holding Limit': { label: 'Holding limit', value: z.number() } }),
    ).toThrow(/must be written in lower-case words joined by dots/);
    expect(() => defineSettings({ 'holding.limit': { label: ' ', value: z.number() } })).toThrow(
      /has no name for a person to read/,
    );
  });
});
