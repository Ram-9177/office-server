import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { OFFICE_CATALOGUE } from '../access';
import { Refusal } from '../http/errors';
import { mailLogin } from '../signin/mail-login';
import { input } from '../http/input';
import { route, type RouteDefinition } from '../http/route';
import { officeAsAWhole } from '../services/businesses';
import {
  checkDepartment,
  endRole,
  giveLogin,
  giveRole,
  people,
  personOf,
  type PersonRow,
} from '../services/people';
import { logins, plainLogin, showLogin, type LoginRow } from '../signin/logins';

/**
 * People (Sri, 5 December 2026): only the admin adds a person, with a login and roles in the same
 * step, and changes them later. While the office runs on its own the list of people is the office's;
 * when it joins UOS the platform fills it and `office.person.manage` leaves the admin's bundle.
 *
 * A person is never deleted. Someone who leaves is marked as left: every role ends, the login is
 * switched off, and the history keeps their name.
 */
const name = z
  .string({ error: 'Type the person’s name.' })
  .trim()
  .min(2, { error: 'Type the person’s name.' })
  .max(120, { error: 'A name is at most 120 letters.' });
const email = z
  .string()
  .trim()
  .toLowerCase()
  .max(200)
  .regex(/^[^@\s]+@[^@\s]+$/, { error: 'Type an email address like meena@office.in.' });
const mobile = z
  .string()
  .trim()
  .refine(
    (typed) =>
      /^\+?[0-9][0-9 -]{8,20}$/.test(typed) && /^\d{10,15}$/.test(typed.replace(/\D/g, '')),
    { error: 'Type a mobile number of 10 to 15 digits, like +91 98480 12345.' },
  );
const loginName = z
  .string({ error: 'Type the login name.' })
  .transform(plainLogin)
  .pipe(
    z.string().regex(/^[a-z0-9][a-z0-9._@-]{2,79}$/, {
      error:
        'A login name is 3 to 80 small letters, digits, dots, dashes or @, like babu or babu@office.',
    }),
  );
const moment = (sentence: string) => z.iso.datetime({ offset: true, error: sentence });
const roleWanted = z.strictObject({
  role: z.enum(OFFICE_CATALOGUE.roles as [string, ...string[]], {
    error: 'Pick a role from the list.',
  }),
  businessId: input.id('Pick a Business from the list.').nullable().default(null),
  startsAt: moment('Give the moment the role starts as a date and a time.').optional(),
  endsAt: moment('Give the moment the role ends as a date and a time.').optional(),
});
const asWanted = (each: z.infer<typeof roleWanted>) => ({
  role: each.role,
  businessId: each.businessId,
  startsAt: each.startsAt === undefined ? null : new Date(each.startsAt),
  endsAt: each.endsAt === undefined ? null : new Date(each.endsAt),
});

interface RoleRow {
  id: string;
  user_id: string;
  role: string;
  business_id: string | null;
  starts_at: Date | null;
  ends_at: Date | null;
  business_code: string | null;
  business_name: string | null;
}

const isLive = (row: Pick<RoleRow, 'starts_at' | 'ends_at'>, now: Date) =>
  (row.starts_at === null || row.starts_at <= now) && (row.ends_at === null || row.ends_at > now);

const showPerson = (row: PersonRow & { department_name?: string | null }) => ({
  id: row.id,
  name: row.display_name,
  email: row.email,
  mobile: row.mobile,
  department:
    row.department_id === null
      ? null
      : { id: row.department_id, name: row.department_name ?? null },
  leftAt: row.left_at?.toISOString() ?? null,
});

function changedFields<T extends Record<string, unknown>>(
  before: T,
  after: T,
): { before: Partial<T>; after: Partial<T> } {
  const out = { before: {} as Partial<T>, after: {} as Partial<T> };
  for (const key of Object.keys(after) as (keyof T)[]) {
    if (before[key] === after[key]) continue;
    out.before[key] = before[key];
    out.after[key] = after[key];
  }
  return out;
}

function emailTaken(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    (err as { code?: string; constraint?: string }).code === '23505' &&
    (err as { constraint?: string }).constraint === 'shadow_users_one_email'
  );
}

export const PEOPLE_ROUTES: RouteDefinition[] = [
  route({
    method: 'get',
    path: '/departments',
    permission: 'office.role.view',
    kind: 'read',
    async work({ tx, user, access }) {
      access.requireAt(officeAsAWhole(user.campusId));
      const rows = await tx
        .withSchema('office')
        .table('shadow_departments')
        .where('campus_id', user.campusId)
        .orderBy('name')
        .limit(500)
        .select<{ id: string; name: string }[]>('id', 'name');
      return { status: 200, body: { rows } };
    },
  }),

  route({
    method: 'get',
    path: '/people/:id',
    permission: 'office.role.view',
    kind: 'read',
    input: { params: z.object({ id: input.id() }) },
    async work({ tx, user, now, params, access }) {
      access.requireAt(officeAsAWhole(user.campusId));
      const person = await people(tx)
        .leftJoin('shadow_departments', 'shadow_departments.id', 'shadow_users.department_id')
        .where({ 'shadow_users.id': params.id, 'shadow_users.campus_id': user.campusId })
        .first<(PersonRow & { department_name: string | null }) | undefined>(
          'shadow_users.id',
          'shadow_users.campus_id',
          'shadow_users.department_id',
          'shadow_users.display_name',
          'shadow_users.email',
          'shadow_users.left_at',
          'shadow_departments.name as department_name',
        );
      if (person === undefined) {
        throw new Refusal(404, 'NOT_FOUND', 'There is no such person in this office.');
      }
      const login = await logins(tx)
        .where({ user_id: person.id, campus_id: user.campusId })
        .first<LoginRow | undefined>();
      const held = await tx
        .withSchema('office')
        .table('user_roles')
        .leftJoin('businesses', 'businesses.id', 'user_roles.business_id')
        .where({ 'user_roles.user_id': person.id, 'user_roles.campus_id': user.campusId })
        .orderBy([
          { column: 'user_roles.created_at', order: 'desc' },
          { column: 'user_roles.id', order: 'asc' },
        ])
        .limit(200)
        .select<RoleRow[]>(
          'user_roles.*',
          'businesses.code as business_code',
          'businesses.name as business_name',
        );
      return {
        status: 200,
        body: {
          ...showPerson(person),
          login:
            login === undefined
              ? null
              : showLogin({ ...login, person_name: person.display_name }, now),
          roles: held.map((row) => ({
            assignmentId: row.id,
            role: row.role,
            label: OFFICE_CATALOGUE.labelOf(row.role) ?? row.role,
            business:
              row.business_id === null
                ? null
                : { id: row.business_id, code: row.business_code, name: row.business_name },
            startsAt: row.starts_at?.toISOString() ?? null,
            endsAt: row.ends_at?.toISOString() ?? null,
            live: isLive(row, now),
          })),
        },
      };
    },
  }),

  route({
    method: 'post',
    path: '/people',
    permission: 'office.person.manage',
    kind: 'act',
    input: {
      body: z.strictObject({
        name,
        email: email.nullable().default(null),
        mobile: mobile.nullable().default(null),
        departmentId: input.id('Pick a department from the list.').nullable().default(null),
        login: loginName.nullable().default(null),
        mail: z.boolean().optional(),
        roles: z.array(roleWanted).max(20, { error: 'Give at most 20 roles at once.' }).default([]),
      }),
    },
    async work({ tx, user, now, body, access, record }) {
      const office = officeAsAWhole(user.campusId);
      access.requireAt(office);
      await checkDepartment(tx, user.campusId, body.departmentId);
      let made: PersonRow | undefined;
      try {
        [made] = await people(tx)
          .insert({
            id: randomUUID(),
            org_id: user.orgId,
            campus_id: user.campusId,
            department_id: body.departmentId,
            display_name: body.name,
            email: body.email,
            mobile: body.mobile,
          })
          .returning<PersonRow[]>([
            'id',
            'campus_id',
            'department_id',
            'display_name',
            'email',
            'mobile',
            'left_at',
          ]);
      } catch (err) {
        if (emailTaken(err)) {
          throw new Refusal(409, 'EMAIL_TAKEN', 'Someone in this office already has that email.');
        }
        throw err;
      }
      if (made === undefined) throw new Error('The person was not written.');
      await record({
        place: office,
        recordType: 'person',
        recordId: made.id,
        change: {
          after: {
            name: made.display_name,
            email: made.email,
            mobile: made.mobile,
            departmentId: made.department_id,
          },
        },
      });
      // Sri, 8 Dec: with an email and no login name, the email is the login name and the first
      // password goes to it; the admin types only the name, the email and the mobile.
      const loginWanted =
        body.login ??
        (body.email !== null && (body.mail !== false || body.roles.length > 0) ? body.email : null);
      if (body.roles.length > 0 && loginWanted === null) {
        throw new Refusal(
          400,
          'INVALID_INPUT',
          'Give an email or a login name too: a role is of no use without a way to sign in.',
        );
      }
      if (
        loginWanted !== null &&
        body.login === null &&
        !/^[a-z0-9][a-z0-9._@-]{2,79}$/.test(loginWanted)
      ) {
        throw new Refusal(
          400,
          'INVALID_INPUT',
          'This email cannot be a login name. Type a login name for them, like lakshmi.',
        );
      }
      const login =
        loginWanted === null
          ? undefined
          : await giveLogin(tx, user, now, record, made, loginWanted);
      // Sent to the new person's email when the admin asks (8 Dec); otherwise shown once, as before.
      const shownLogin = async (
        given: NonNullable<typeof login>,
        personName: string,
      ): Promise<Record<string, unknown>> => {
        const shown = showLogin({ ...given.row, person_name: personName }, now);
        // Mailed by default when there is an address (8 Dec); `mail: false` shows it instead.
        if (body.mail === false || made.email === null)
          return { ...shown, temporaryPassword: given.temporaryPassword };
        const out = await mailLogin(
          tx,
          user.campusId,
          given.row.user_id,
          given.row.login,
          given.temporaryPassword,
          false,
        );
        if (out.mailedTo === null)
          return { ...shown, ...out, temporaryPassword: given.temporaryPassword };
        await record({
          place: office,
          recordType: 'login',
          recordId: given.row.id,
          change: { mailedTo: out.mailedTo },
        });
        return { ...shown, mailedTo: out.mailedTo };
      };
      const given = [];
      for (const each of body.roles) {
        const role = await giveRole(tx, user, now, record, made, asWanted(each));
        given.push({ assignmentId: role.id, role: each.role, businessId: each.businessId });
      }
      return {
        status: 201,
        body: {
          ...showPerson(made),
          login: login === undefined ? null : await shownLogin(login, made.display_name),
          roles: given,
        },
      };
    },
  }),

  route({
    method: 'patch',
    path: '/people/:id',
    permission: 'office.person.manage',
    kind: 'act',
    input: {
      params: z.object({ id: input.id() }),
      body: z
        .strictObject({
          name: name.optional(),
          email: email.nullable().optional(),
          mobile: mobile.nullable().optional(),
          departmentId: input.id('Pick a department from the list.').nullable().optional(),
        })
        .refine((b) => Object.keys(b).length > 0, { error: 'Change at least one thing.' }),
    },
    async work({ tx, user, params, body, access, record, unchanged }) {
      const office = officeAsAWhole(user.campusId);
      access.requireAt(office);
      const before = await personOf(tx, user.campusId, params.id, true);
      if (body.departmentId !== undefined) {
        await checkDepartment(tx, user.campusId, body.departmentId);
      }
      const after = {
        display_name: body.name ?? before.display_name,
        email: body.email === undefined ? before.email : body.email,
        mobile: body.mobile === undefined ? before.mobile : body.mobile,
        department_id: body.departmentId === undefined ? before.department_id : body.departmentId,
      };
      if (
        after.display_name === before.display_name &&
        after.email === before.email &&
        after.department_id === before.department_id
      ) {
        unchanged();
        return { status: 200, body: showPerson(before) };
      }
      let done: PersonRow | undefined;
      try {
        [done] = await people(tx)
          .where('id', before.id)
          .update({ ...after, updated_at: tx.fn.now() })
          .returning<PersonRow[]>([
            'id',
            'campus_id',
            'department_id',
            'display_name',
            'email',
            'mobile',
            'left_at',
          ]);
      } catch (err) {
        if (emailTaken(err)) {
          throw new Refusal(409, 'EMAIL_TAKEN', 'Someone in this office already has that email.');
        }
        throw err;
      }
      if (done === undefined) throw new Error('The person was not changed.');
      await record({
        place: office,
        recordType: 'person',
        recordId: before.id,
        // Only what changed: a field left as it was is no line of the history.
        change: changedFields(
          {
            name: before.display_name,
            email: before.email,
            mobile: before.mobile,
            departmentId: before.department_id,
          },
          {
            name: done.display_name,
            email: done.email,
            mobile: done.mobile,
            departmentId: done.department_id,
          },
        ),
      });
      return { status: 200, body: showPerson(done) };
    },
  }),

  route({
    method: 'post',
    path: '/people/:id/leave',
    permission: 'office.person.manage',
    kind: 'act',
    input: { params: z.object({ id: input.id() }) },
    async work({ tx, user, now, params, access, record, unchanged }) {
      const office = officeAsAWhole(user.campusId);
      access.requireAt(office);
      if (params.id === user.userId) {
        throw new Refusal(403, 'OWN_WORK', 'You cannot mark yourself as left. Another admin must.');
      }
      const person = await personOf(tx, user.campusId, params.id, true);
      if (person.left_at !== null) {
        unchanged();
        return { status: 200, body: showPerson(person) };
      }
      const live = await tx
        .withSchema('office')
        .table('user_roles')
        .where({ user_id: person.id, campus_id: user.campusId })
        .andWhere((dates) => {
          void dates.whereNull('ends_at').orWhere('ends_at', '>', now);
        })
        .forUpdate()
        .select<RoleRow[]>('*');
      // Every role ends, the last admin's refusal included: the office is never left without one.
      for (const each of live) await endRole(tx, user, now, record, each);
      const login = await logins(tx)
        .where({ user_id: person.id, campus_id: user.campusId })
        .whereNull('off_at')
        .update({ off_at: now, off_by: user.userId, updated_at: tx.fn.now() })
        .returning<{ id: string }[]>('id');
      for (const each of login) {
        await record({
          place: office,
          recordType: 'login',
          recordId: each.id,
          change: { before: { on: true }, after: { on: false } },
        });
      }
      const [done] = await people(tx)
        .where('id', person.id)
        .update({ left_at: now, updated_at: tx.fn.now() })
        .returning<PersonRow[]>([
          'id',
          'campus_id',
          'department_id',
          'display_name',
          'email',
          'mobile',
          'left_at',
        ]);
      if (done === undefined) throw new Error('The person was not changed.');
      await record({
        place: office,
        recordType: 'person',
        recordId: person.id,
        change: { before: { leftAt: null }, after: { leftAt: now.toISOString() } },
      });
      return { status: 200, body: showPerson(done) };
    },
  }),

  route({
    method: 'post',
    path: '/people/:id/return',
    permission: 'office.person.manage',
    kind: 'act',
    input: { params: z.object({ id: input.id() }) },
    async work({ tx, user, params, access, record, unchanged }) {
      const office = officeAsAWhole(user.campusId);
      access.requireAt(office);
      const person = await personOf(tx, user.campusId, params.id, true);
      if (person.left_at === null) {
        unchanged();
        return { status: 200, body: showPerson(person) };
      }
      const [done] = await people(tx)
        .where('id', person.id)
        .update({ left_at: null, updated_at: tx.fn.now() })
        .returning<PersonRow[]>([
          'id',
          'campus_id',
          'department_id',
          'display_name',
          'email',
          'mobile',
          'left_at',
        ]);
      if (done === undefined) throw new Error('The person was not changed.');
      // Roles and the login stay ended and off: the admin gives them again, on purpose.
      await record({
        place: office,
        recordType: 'person',
        recordId: person.id,
        change: { before: { leftAt: person.left_at.toISOString() }, after: { leftAt: null } },
      });
      return { status: 200, body: showPerson(done) };
    },
  }),
];
