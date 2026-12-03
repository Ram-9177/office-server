import type { Knex } from 'knex';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { OFFICE_CATALOGUE } from '../../src/access';
import { BUSINESS } from '../../src/db/seeds/businesses';
import { PERSON } from '../../src/db/seeds/people-and-structure';
import { SEEDED_ROLES } from '../../src/db/seeds/roles';
import { resetDatabase } from '../../src/db/setup';
import { adminOfTestDb, appOfTestDb } from '../db/support';
import { realApp } from '../support/app';
import { NOW, passFor } from '../support/passes';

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

const me = (person: Parameters<typeof passFor>[0]) =>
  request(realApp(db))
    .get('/me')
    .set('Authorization', `Bearer ${passFor(person)}`);

describe('GET /me: who the caller is in the office', () => {
  it('Anand is the Records owner of his campus', async () => {
    const res = await me(PERSON.anand);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      person: { id: PERSON.anand.id, name: 'Anand' },
      // Office's own time, by its clock, for the screen to show. The clock of a test does not stand.
      time: { now: NOW.toISOString(), stands: false },
      roles: [
        {
          assignmentId: SEEDED_ROLES[0].id,
          role: 'records_owner',
          label: 'Records owner',
          campusId: PERSON.anand.campusId,
          campusName: 'Head Office',
          businessId: null,
          business: null,
          permissions: OFFICE_CATALOGUE.permissionsOf('records_owner'),
        },
        // He is also named for the limited Business, which his role for the whole office does not reach.
        {
          assignmentId: SEEDED_ROLES[8].id,
          role: 'records_owner',
          label: 'Records owner',
          campusId: PERSON.anand.campusId,
          campusName: 'Head Office',
          businessId: BUSINESS.family.id,
          business: { code: 'FH', name: 'Family Holdings' },
          permissions: OFFICE_CATALOGUE.permissionsOf('records_owner'),
        },
      ],
    });
  });

  it('Babu holds two roles, and the switcher is given both', async () => {
    const res = await me(PERSON.babu);
    const roles = (res.body as { roles: { label: string }[] }).roles;

    expect(roles.map((role) => role.label).sort()).toEqual(['Confidential room', 'Office staff']);
  });

  it('each person gets only their own roles: another campus, another organisation', async () => {
    const meena = (await me(PERSON.meena)).body as { roles: { campusName: string }[] };
    const ravi = (await me(PERSON.ravi)).body as {
      person: { name: string };
      roles: { label: string; campusName: string }[];
    };

    expect(meena.roles.map((role) => role.campusName)).toEqual(['City Office']);
    expect(ravi.person.name).toBe('Ravi');
    expect(ravi.roles).toMatchObject([{ label: 'Records owner', campusName: 'North Office' }]);
  });

  it('a person with no office role is refused, like on every route', async () => {
    const res = await me(PERSON.sagar);

    expect([res.status, (res.body as { code: string }).code]).toEqual([403, 'NOT_ALLOWED']);
  });

  it('nobody without a pass', async () => {
    expect((await request(realApp(db)).get('/me')).status).toBe(401);
  });
});
