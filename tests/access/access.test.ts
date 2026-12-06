import type { Knex } from 'knex';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { accessOf, defineCatalogue, liveGrants, type Grant } from '../../src/access';
import { inScope } from '../../src/db/scope';
import { CAMPUS, PERSON } from '../../src/db/seeds/people-and-structure';
import { resetDatabase } from '../../src/db/setup';
import { Refusal } from '../../src/http/errors';
import { adminOfTestDb, appOfTestDb, scopeOf, superuserOfTestDb } from '../db/support';
import { giveRole, BUSINESS } from '../support/roles';

const catalogue = defineCatalogue({
  permissions: {
    'office.request.view': 'See requests',
    'office.request.raise': 'Raise a request',
    'office.request.approve': 'Approve a request',
    'office.gate.open': 'Open the gate',
  },
  roles: {
    manager: {
      label: 'Manager',
      permissions: ['office.request.view', 'office.request.raise', 'office.request.approve'],
    },
    cook: { label: 'Cook', permissions: ['office.request.view', 'office.request.raise'] },
    guard: { label: 'Guard', permissions: ['office.gate.open'] },
  },
});

const MAIN = { campusId: CAMPUS.aMain.id, businessId: BUSINESS.uni.id };
const SAI = { campusId: CAMPUS.aMain.id, businessId: BUSINESS.trust.id };
const CITY = { campusId: CAMPUS.aCity.id, businessId: BUSINESS.cityTrust.id };
const MAIN_CAMPUS = { campusId: CAMPUS.aMain.id, businessId: null };

let n = 0;
const grant = (role: string, place: { campusId: string; businessId: string | null }): Grant => ({
  assignmentId: `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`,
  role,
  ...place,
});

/** The refusal an act throws, as the caller would get it. */
function refused(act: () => unknown): [status: number, code: string, sentence: string] | 'allowed' {
  try {
    act();
    return 'allowed';
  } catch (err) {
    if (err instanceof Refusal) return [err.status, err.code, err.message];
    throw err;
  }
}

describe('may this person do this, here?', () => {
  it('the right role, in its own office: yes', () => {
    const access = accessOf(catalogue, [grant('cook', MAIN)]);

    expect(access.may('office.request.raise', MAIN)).toBe(true);
    expect(access.may('office.request.view', MAIN)).toBe(true);
  });

  it('another role: no', () => {
    const access = accessOf(catalogue, [grant('guard', MAIN)]);

    expect(access.may('office.request.raise', MAIN)).toBe(false);
    expect(access.may('office.request.approve', MAIN)).toBe(false);
    expect(accessOf(catalogue, [grant('cook', MAIN)]).may('office.request.approve', MAIN)).toBe(
      false,
    );
  });

  it('the right role, in another office: no', () => {
    const access = accessOf(catalogue, [grant('cook', MAIN)]);

    expect(access.may('office.request.raise', SAI)).toBe(false);
    expect(access.may('office.request.raise', CITY)).toBe(false);
  });

  it('a role held for every office of a campus covers each office there, and the campus as a whole', () => {
    const access = accessOf(catalogue, [grant('cook', MAIN_CAMPUS)]);

    expect(access.may('office.request.raise', MAIN)).toBe(true);
    expect(access.may('office.request.raise', SAI)).toBe(true);
    expect(access.may('office.request.raise', MAIN_CAMPUS)).toBe(true);
    // And no other campus, even of the same organisation.
    expect(access.may('office.request.raise', CITY)).toBe(false);
    expect(
      access.may('office.request.raise', { campusId: CAMPUS.aCity.id, businessId: null }),
    ).toBe(false);
  });

  it('a role held in one office does not cover the campus as a whole', () => {
    const access = accessOf(catalogue, [grant('manager', MAIN)]);

    expect(access.may('office.request.approve', MAIN_CAMPUS)).toBe(false);
  });

  it('a person with no role may do nothing; a role the catalogue does not know gives nothing', () => {
    expect(accessOf(catalogue, []).may('office.request.view', MAIN)).toBe(false);
    expect(accessOf(catalogue, [grant('owner', MAIN)]).may('office.request.view', MAIN)).toBe(
      false,
    );
  });

  it('several roles add up, each inside its own office', () => {
    const access = accessOf(catalogue, [grant('cook', MAIN), grant('manager', SAI)]);

    expect(access.may('office.request.approve', SAI)).toBe(true);
    expect(access.may('office.request.approve', MAIN)).toBe(false);
    expect(access.may('office.request.raise', MAIN)).toBe(true);
  });

  it('holding a permission somewhere is not holding it here', () => {
    const access = accessOf(catalogue, [grant('manager', SAI)]);

    expect(access.holdsAnywhere('office.request.approve')).toBe(true);
    expect(access.holdsAnywhere('office.gate.open')).toBe(false);
    expect(access.may('office.request.approve', MAIN)).toBe(false);
  });
});

describe('which businesses of a campus a person may do something in', () => {
  it('the businesses of their roles, each once, and only of that campus', () => {
    const access = accessOf(catalogue, [
      grant('cook', MAIN),
      grant('manager', MAIN),
      grant('cook', SAI),
      grant('cook', CITY),
      grant('guard', { campusId: CAMPUS.aMain.id, businessId: 'not-a-request-office' }),
    ]);

    expect(access.businessesIn('office.request.view', CAMPUS.aMain.id)).toEqual([
      BUSINESS.uni.id,
      BUSINESS.trust.id,
    ]);
    expect(access.businessesIn('office.request.approve', CAMPUS.aMain.id)).toEqual([
      BUSINESS.uni.id,
    ]);
    expect(access.businessesIn('office.request.view', CAMPUS.aCity.id)).toEqual([
      BUSINESS.cityTrust.id,
    ]);
  });

  it('every office, when a role is held for the whole campus', () => {
    const access = accessOf(catalogue, [grant('cook', MAIN), grant('cook', MAIN_CAMPUS)]);

    expect(access.businessesIn('office.request.view', CAMPUS.aMain.id)).toBe('every');
  });

  it('none, when no role there holds it', () => {
    const access = accessOf(catalogue, [grant('guard', MAIN_CAMPUS)]);

    expect(access.businessesIn('office.request.view', CAMPUS.aMain.id)).toEqual([]);
  });
});

describe('a Business limited to named people', () => {
  const LIMITED = { ...MAIN, limited: true };

  it('a role held for the whole office does not reach it', () => {
    const access = accessOf(catalogue, [grant('manager', MAIN_CAMPUS)]);

    expect(access.may('office.request.view', MAIN)).toBe(true);
    expect(access.may('office.request.view', LIMITED)).toBe(false);
    expect(refused(() => access.mustAllow('office.request.view', LIMITED))).toEqual([
      403,
      'NOT_ALLOWED_HERE',
      'You are not allowed to do this in this Business.',
    ]);
    expect(refused(() => access.actingAs('office.request.raise', LIMITED))).not.toBe('allowed');
  });

  it('a role that names the Business does, and its holder is the only one an act there is stamped with', () => {
    const named = grant('cook', MAIN);
    const access = accessOf(catalogue, [grant('manager', MAIN_CAMPUS), named]);

    expect(access.may('office.request.raise', LIMITED)).toBe(true);
    expect(access.actingAs('office.request.raise', LIMITED)).toBe(named);
    // The named role is a cook's: it gives what a cook may do there, and no more.
    expect(access.may('office.request.approve', LIMITED)).toBe(false);
  });

  it('the office as a whole is never limited: a role held for the whole office still covers it', () => {
    const access = accessOf(catalogue, [grant('manager', MAIN_CAMPUS)]);

    expect(access.may('office.request.view', { ...MAIN_CAMPUS, limited: true })).toBe(true);
  });

  it('for a list: how far a permission reaches, with the Businesses a role names each once', () => {
    const access = accessOf(catalogue, [
      grant('manager', MAIN_CAMPUS),
      grant('cook', MAIN),
      grant('cook', MAIN),
      grant('guard', SAI),
      grant('cook', CITY),
    ]);

    expect(access.reachIn('office.request.view', CAMPUS.aMain.id)).toEqual({
      open: true,
      limited: false,
      named: [BUSINESS.uni.id],
    });
    expect(access.reachIn('office.gate.open', CAMPUS.aMain.id)).toEqual({
      open: false,
      limited: false,
      named: [BUSINESS.trust.id],
    });
    expect(access.reachIn('office.request.approve', CAMPUS.aCity.id)).toEqual({
      open: false,
      limited: false,
      named: [],
    });
  });

  it('a role that reaches every limited Business does so without being named, and only with its own permissions', () => {
    const owner = defineCatalogue({
      permissions: {
        'office.request.view': 'See requests',
        'office.request.raise': 'Raise a request',
        'office.limited.reach': 'Reach every limited Business',
      },
      roles: {
        owner: { label: 'Owner', permissions: ['office.request.view', 'office.limited.reach'] },
        cook: { label: 'Cook', permissions: ['office.request.view', 'office.request.raise'] },
      },
    });
    const access = accessOf(owner, [grant('owner', MAIN_CAMPUS), grant('cook', MAIN_CAMPUS)]);

    expect(access.may('office.request.view', LIMITED)).toBe(true);
    // The cook's role does not reach it, so what only the cook may do is not allowed there.
    expect(access.may('office.request.raise', LIMITED)).toBe(false);
    expect(access.reachIn('office.request.view', CAMPUS.aMain.id)).toEqual({
      open: true,
      limited: true,
      named: [],
    });
    expect(access.reachIn('office.request.raise', CAMPUS.aMain.id)).toEqual({
      open: true,
      limited: false,
      named: [],
    });
  });
});

describe('the role an act is done as', () => {
  const cookAtMain = grant('cook', MAIN);
  const managerAtMain = grant('manager', MAIN);
  const guardAtMain = grant('guard', MAIN);

  it('the only role that can do it here, when nothing was picked', () => {
    const access = accessOf(catalogue, [cookAtMain, guardAtMain]);

    expect(access.actingAs('office.request.raise', MAIN)).toEqual(cookAtMain);
  });

  it('the role that was picked, when several can do it here', () => {
    const picked = accessOf(catalogue, [cookAtMain, managerAtMain], managerAtMain.assignmentId);

    expect(picked.actingAs('office.request.raise', MAIN)).toEqual(managerAtMain);
  });

  it('nobody is guessed: several roles can do it and none was picked', () => {
    const access = accessOf(catalogue, [cookAtMain, managerAtMain]);

    expect(refused(() => access.actingAs('office.request.raise', MAIN))).toEqual([
      400,
      'CHOOSE_ROLE',
      'You hold more than one role that can do this here. Pick the role you are working in, then try again.',
    ]);
  });

  it('no role of theirs can do it here', () => {
    const access = accessOf(catalogue, [cookAtMain]);

    expect(refused(() => access.actingAs('office.request.approve', MAIN))).toEqual([
      403,
      'NOT_ALLOWED_HERE',
      'You are not allowed to do this in this Business.',
    ]);
    expect(refused(() => access.actingAs('office.request.raise', SAI))).toEqual([
      403,
      'NOT_ALLOWED_HERE',
      'You are not allowed to do this in this Business.',
    ]);
  });

  it('the role that was picked cannot do it here, though another of theirs could', () => {
    const access = accessOf(catalogue, [cookAtMain, managerAtMain], cookAtMain.assignmentId);

    expect(refused(() => access.actingAs('office.request.approve', MAIN))).toEqual([
      403,
      'WRONG_ROLE',
      'The role you are working in cannot do this here. If another of your roles can, switch to it and try again.',
    ]);
  });

  it('the role that was picked is not theirs, or is over', () => {
    const access = accessOf(catalogue, [cookAtMain], managerAtMain.assignmentId);

    expect(refused(() => access.actingAs('office.request.raise', MAIN))).toEqual([
      403,
      'ROLE_NOT_YOURS',
      'The role you picked is not yours any more. Pick your role again.',
    ]);
  });
});

describe('the roles a person holds now (from the database, by the clock of the office)', () => {
  let admin: Knex;
  let app: Knex;
  let root: Knex;
  beforeAll(async () => {
    admin = adminOfTestDb();
    app = appOfTestDb();
    root = superuserOfTestDb();
    await resetDatabase(admin);
  });
  afterAll(async () => {
    await Promise.all([admin.destroy(), app.destroy(), root.destroy()]);
  });

  const at = (time: string) => new Date(`2026-11-11T${time}:00+05:30`);
  const grantsOf = (
    person: { id: string; orgId: string; campusId: string },
    now: Date,
    scope = scopeOf(person),
  ) => inScope(app, scope, (tx) => liveGrants(tx, person.id, now));

  it("are the person's own, each with its campus and its office, and nobody else's", async () => {
    const cook = await giveRole(root, PERSON.arjun, 'cook', { businessId: BUSINESS.uni.id });
    const helper = await giveRole(root, PERSON.arjun, 'guard');
    await giveRole(root, PERSON.kiran, 'manager');

    expect(await grantsOf(PERSON.arjun, at('08:50'))).toEqual([
      {
        assignmentId: cook,
        role: 'cook',
        campusId: CAMPUS.aMain.id,
        businessId: BUSINESS.uni.id,
      },
      { assignmentId: helper, role: 'guard', campusId: CAMPUS.aMain.id, businessId: null },
    ]);
    expect(await grantsOf(PERSON.anil, at('08:50'))).toEqual([]);
  });

  it('a role with dates works only inside them: from its first moment, and not from its last', async () => {
    await giveRole(root, PERSON.drRao, 'cook', {
      startsAt: '2026-11-11T09:00:00+05:30',
      endsAt: '2026-11-11T17:00:00+05:30',
    });
    const roles = async (time: string) =>
      (await grantsOf(PERSON.drRao, at(time))).map((each) => each.role);

    expect(await roles('08:59')).toEqual([]);
    expect(await roles('09:00')).toEqual(['cook']);
    expect(await roles('16:59')).toEqual(['cook']);
    expect(await roles('17:00')).toEqual([]);
  });

  it('a role with only a start, or only an end, is open on the other side', async () => {
    await giveRole(root, PERSON.mohan, 'cook', { startsAt: '2026-11-11T09:00:00+05:30' });
    await giveRole(root, PERSON.mohan, 'guard', { endsAt: '2026-11-11T09:00:00+05:30' });
    const roles = async (time: string) =>
      (await grantsOf(PERSON.mohan, at(time))).map((each) => each.role);

    expect(await roles('08:00')).toEqual(['guard']);
    expect(await roles('09:00')).toEqual(['cook']);
    expect(await roles('23:00')).toEqual(['cook']);
  });

  it('only the roles within reach of the pass: a role in another campus needs a pass that reaches it', async () => {
    await giveRole(root, PERSON.divya, 'cook', { businessId: BUSINESS.uni.id });
    await giveRole(root, PERSON.divya, 'manager', {
      campusId: CAMPUS.aCity.id,
      businessId: BUSINESS.cityTrust.id,
    });
    const roles = async (scope: Parameters<typeof inScope>[1]) =>
      (await grantsOf(PERSON.divya, at('08:50'), scope)).map((each) => each.role);

    expect(await roles(scopeOf(PERSON.divya))).toEqual(['cook']);
    expect(await roles(scopeOf(PERSON.divya, 'ALL'))).toEqual(['cook', 'manager']);
  });
});
