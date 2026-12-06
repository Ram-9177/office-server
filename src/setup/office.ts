import { randomUUID } from 'node:crypto';
import type { Knex } from 'knex';
import { z } from 'zod';
import { setScope } from '../db/scope';
import { SCHEMA } from '../db/knex';
import { hashPassword, temporaryPassword } from '../signin/secrets';

/**
 * Setting up a real office, without the platform (the plan, "going live").
 *
 * Kitchen and the platform would fill the copies of people and structure (`shadow_*`). The Chairman's
 * Office runs on its own first, so this fills them from one small file that Sri writes: the
 * organisation, the office, its people, and who the first admin is. Running it again with more people
 * adds them, and changes nothing else. It gives the first admin a login with a password to start with,
 * printed once.
 */
const id = z.uuid({ error: 'Each id must be a UUID. Leave it out and one is made for you.' });
export const OFFICE_FILE = z.strictObject({
  organisation: z.strictObject({ id: id.optional(), name: z.string().min(2).max(120) }),
  office: z.strictObject({ id: id.optional(), name: z.string().min(2).max(120) }),
  people: z
    .array(
      z.strictObject({
        id: id.optional(),
        name: z.string().min(2).max(120),
        /** The login name, given only to the first admin here; the admin gives the others from the app. */
        admin: z.boolean().optional(),
        login: z
          .string()
          .regex(/^[a-z0-9][a-z0-9._@-]{2,79}$/, {
            error: 'A login name is small letters, like farah.',
          })
          .optional(),
      }),
    )
    .min(1, { error: 'Name at least one person: the first admin.' })
    .max(500),
});
export type OfficeFile = z.infer<typeof OFFICE_FILE>;

export interface SetUp {
  orgId: string;
  campusId: string;
  people: { id: string; name: string }[];
  /** The first admin's login and the password to start with, shown once. */
  firstLogin?: { login: string; password: string };
  /** The assignment that made the first admin an admin: the role an act of the setup is done as. */
  adminAssignmentId: string;
}

/** Writes the office and its people. Ids missing from the file are made, and written back by the caller. */
export async function setUpOffice(
  trx: Knex.Transaction,
  given: OfficeFile,
  at: Date,
): Promise<SetUp> {
  const admins = given.people.filter((each) => each.admin === true);
  if (admins.length !== 1 || admins[0]?.login === undefined) {
    throw new Error('Mark exactly one person as "admin": true, with a "login" name.');
  }
  const orgId = given.organisation.id ?? randomUUID();
  const campusId = given.office.id ?? randomUUID();
  await setScope(trx, { orgId, campusId, campusScope: 'ALL', allowedCampuses: [] });
  const t = (table: string) => trx.withSchema(SCHEMA).table(table);
  const stamps = { created_at: at, updated_at: at };

  await t('shadow_campuses')
    .insert({ id: campusId, org_id: orgId, name: given.office.name, ...stamps })
    .onConflict('id')
    .merge(['name', 'updated_at']);
  const people = given.people.map((each) => ({ ...each, id: each.id ?? randomUUID() }));
  for (const each of people) {
    await t('shadow_users')
      .insert({
        id: each.id,
        org_id: orgId,
        campus_id: campusId,
        department_id: null,
        display_name: each.name,
        ...stamps,
      })
      .onConflict('id')
      .merge(['display_name', 'updated_at']);
  }

  const admin = people.find((each) => each.admin === true);
  if (admin === undefined || admin.login === undefined) throw new Error('No first admin.');
  const hasRole = await t('user_roles')
    .where({ user_id: admin.id, role: 'admin' })
    .first<{ id: string } | undefined>('id');
  const adminAssignmentId = hasRole?.id ?? randomUUID();
  if (hasRole === undefined) {
    await t('user_roles').insert({
      id: adminAssignmentId,
      org_id: orgId,
      campus_id: campusId,
      user_id: admin.id,
      role: 'admin',
      business_id: null,
      ...stamps,
    });
  }
  const hasLogin = await t('logins')
    .where({ campus_id: campusId, user_id: admin.id })
    .first<{ id: string } | undefined>('id');
  let firstLogin: SetUp['firstLogin'];
  if (hasLogin === undefined) {
    const password = temporaryPassword();
    await t('logins').insert({
      org_id: orgId,
      campus_id: campusId,
      user_id: admin.id,
      login: admin.login,
      password_hash: await hashPassword(password),
      must_change: true,
      password_set_at: at,
      created_by: admin.id,
    });
    firstLogin = { login: admin.login, password };
  }
  return {
    orgId,
    campusId,
    people: people.map((each) => ({ id: each.id, name: each.name })),
    ...(firstLogin === undefined ? {} : { firstLogin }),
    adminAssignmentId,
  };
}
