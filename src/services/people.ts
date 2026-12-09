import type { Knex } from 'knex';
import { OFFICE_CATALOGUE } from '../access';
import { Refusal } from '../http/errors';
import type { Recorded } from '../http/route';
import { logins, type LoginRow } from '../signin/logins';
import { hashPassword, temporaryPassword } from '../signin/secrets';
import { businesses, officeAsAWhole, type BusinessRow } from './businesses';

/**
 * People, their logins and their roles, as the admin keeps them (Sri, 5 December 2026).
 *
 * While the office runs on its own, the admin adds people in the app: the copy of people
 * (`shadow_users`) is the office's own list. When the office joins UOS, the platform fills that list
 * instead, and the admin's `office.person.manage` comes out of the catalogue: one line, and the
 * screens and addresses that add or change people stop working. Roles and logins stay the office's.
 */
export interface PersonRow {
  id: string;
  campus_id: string;
  department_id: string | null;
  display_name: string;
  email: string | null;
  mobile: string | null;
  left_at: Date | null;
}

export interface RoleWanted {
  role: string;
  businessId: string | null;
  startsAt: Date | null;
  endsAt: Date | null;
}

interface Acting {
  userId: string;
  orgId: string;
  campusId: string;
}

type Record = (entry: Recorded) => Promise<void>;

export const people = (tx: Knex.Transaction) => tx.withSchema('office').table('shadow_users');
const roles = (tx: Knex.Transaction) => tx.withSchema('office').table('user_roles');

/** One person of this office, or a refusal that says there is none. */
export async function personOf(
  tx: Knex.Transaction,
  campusId: string,
  id: string,
  lock = false,
): Promise<PersonRow> {
  const found = await people(tx)
    .where({ id, campus_id: campusId })
    .modify((q) => {
      if (lock) void q.forUpdate();
    })
    .first<PersonRow | undefined>(
      'id',
      'campus_id',
      'department_id',
      'display_name',
      'email',
      'mobile',
      'left_at',
    );
  if (found === undefined)
    throw new Refusal(404, 'NOT_FOUND', 'There is no such person in this office.');
  return found;
}

/** A department of this office, or a refusal. Empty is allowed: someone outside every department. */
export async function checkDepartment(
  tx: Knex.Transaction,
  campusId: string,
  departmentId: string | null,
): Promise<void> {
  if (departmentId === null) return;
  const found = await tx
    .withSchema('office')
    .table('shadow_departments')
    .where({ id: departmentId, campus_id: campusId })
    .first<{ id: string } | undefined>('id');
  if (found === undefined) throw new Refusal(404, 'NOT_FOUND', 'There is no such department.');
}

/** Gives a login with a password to start with, shown once. The password is never stored or recorded. */
export async function giveLogin(
  tx: Knex.Transaction,
  acting: Acting,
  now: Date,
  record: Record,
  person: Pick<PersonRow, 'id' | 'display_name' | 'left_at'>,
  login: string,
): Promise<{ row: LoginRow; temporaryPassword: string }> {
  if (person.left_at !== null) {
    throw new Refusal(
      409,
      'HAS_LEFT',
      `${person.display_name} has left the office. Bring them back first.`,
    );
  }
  const had = await logins(tx)
    .where({ campus_id: acting.campusId })
    .andWhere((either) => {
      void either.where('user_id', person.id).orWhere('login', login);
    })
    .first<LoginRow | undefined>();
  if (had?.user_id === person.id) {
    throw new Refusal(
      409,
      'HAS_A_LOGIN',
      `${person.display_name} already has a login (${had.login}). Reset it instead.`,
    );
  }
  if (had !== undefined) {
    throw new Refusal(409, 'NAME_TAKEN', `The login name "${login}" is taken. Pick another.`);
  }
  const given = temporaryPassword();
  const [made] = await logins(tx)
    .insert({
      org_id: acting.orgId,
      campus_id: acting.campusId,
      user_id: person.id,
      login,
      password_hash: await hashPassword(given),
      must_change: true,
      password_set_at: now,
      created_by: acting.userId,
    })
    .returning<LoginRow[]>('*');
  if (made === undefined) throw new Error('The login was not written.');
  await record({
    place: officeAsAWhole(acting.campusId),
    recordType: 'login',
    recordId: made.id,
    change: { after: { person: person.id, login: made.login } },
  });
  return { row: made, temporaryPassword: given };
}

/** Gives one role. Never to yourself, never twice at once, never to someone who has left. */
export async function giveRole(
  tx: Knex.Transaction,
  acting: Acting,
  now: Date,
  record: Record,
  person: Pick<PersonRow, 'id' | 'display_name' | 'left_at'>,
  wanted: RoleWanted,
): Promise<{ id: string; business: BusinessRow | undefined }> {
  if (person.id === acting.userId) {
    throw new Refusal(
      403,
      'OWN_WORK',
      'You cannot give a role to yourself. Another admin must give it.',
    );
  }
  if (person.left_at !== null) {
    throw new Refusal(
      409,
      'HAS_LEFT',
      `${person.display_name} has left the office. Bring them back first.`,
    );
  }
  if (!OFFICE_CATALOGUE.roles.includes(wanted.role)) {
    throw new Refusal(400, 'INVALID_INPUT', 'Pick a role from the list.');
  }
  let business: BusinessRow | undefined;
  if (wanted.businessId !== null) {
    business = await businesses(tx)
      .where({ id: wanted.businessId, campus_id: acting.campusId })
      .first<BusinessRow | undefined>();
    if (business === undefined) throw new Refusal(404, 'NOT_FOUND', 'There is no such Business.');
  }
  if (wanted.endsAt !== null && wanted.endsAt <= (wanted.startsAt ?? now)) {
    throw new Refusal(400, 'INVALID_INPUT', 'The role must end after it starts.');
  }
  const same = await roles(tx)
    .where({ user_id: person.id, role: wanted.role, campus_id: acting.campusId })
    .modify((q) => {
      if (wanted.businessId === null) void q.whereNull('business_id');
      else void q.where('business_id', wanted.businessId);
    })
    .andWhere((dates) => {
      void dates.whereNull('ends_at').orWhere('ends_at', '>', now);
    })
    .first<{ id: string } | undefined>('id');
  if (same !== undefined) {
    throw new Refusal(
      409,
      'ALREADY_EXISTS',
      `${person.display_name} already holds this role${business === undefined ? '' : ` for ${business.name}`}.`,
    );
  }
  const [made] = await roles(tx)
    .insert({
      org_id: acting.orgId,
      campus_id: acting.campusId,
      user_id: person.id,
      role: wanted.role,
      business_id: wanted.businessId,
      starts_at: wanted.startsAt,
      ends_at: wanted.endsAt,
    })
    .returning<{ id: string }[]>('id');
  if (made === undefined) throw new Error('The role was not written.');
  await record({
    place: officeAsAWhole(acting.campusId),
    recordType: 'role',
    recordId: made.id,
    change: {
      after: {
        userId: person.id,
        role: wanted.role,
        businessId: wanted.businessId,
        startsAt: wanted.startsAt?.toISOString() ?? null,
        endsAt: wanted.endsAt?.toISOString() ?? null,
      },
    },
  });
  return { id: made.id, business };
}

/**
 * Ends one role now. Gives false when it had ended already. The office is never left without someone
 * who can give roles.
 */
export async function endRole(
  tx: Knex.Transaction,
  acting: Acting,
  now: Date,
  record: Record,
  found: {
    id: string;
    user_id: string;
    role: string;
    business_id: string | null;
    starts_at?: Date | null;
    ends_at: Date | null;
  },
): Promise<boolean> {
  if (found.ends_at !== null && found.ends_at <= now) return false;
  if (found.business_id === null && OFFICE_CATALOGUE.holds(found.role, 'office.role.give')) {
    const givers = OFFICE_CATALOGUE.roles.filter((key) =>
      OFFICE_CATALOGUE.holds(key, 'office.role.give'),
    );
    const others = await roles(tx)
      .where('campus_id', acting.campusId)
      .whereNull('business_id')
      .whereIn('role', givers)
      .whereNot('id', found.id)
      .andWhere((dates) => {
        void dates.whereNull('starts_at').orWhere('starts_at', '<=', now);
      })
      .andWhere((dates) => {
        void dates.whereNull('ends_at').orWhere('ends_at', '>', now);
      })
      .forUpdate()
      .select<{ id: string }[]>('id');
    if (others.length === 0) {
      throw new Refusal(
        409,
        'LAST_ADMIN',
        'This is the last role in the office that can give roles. Give it to someone else first.',
      );
    }
  }
  // A role that has not begun yet ends a moment after its start, so it is never live: the table
  // holds no role that ends before it starts.
  const endsAt =
    found.starts_at !== undefined && found.starts_at !== null && found.starts_at >= now
      ? new Date(found.starts_at.getTime() + 1)
      : now;
  const [ended] = await roles(tx)
    .where('id', found.id)
    .andWhere((dates) => {
      void dates.whereNull('ends_at').orWhere('ends_at', '>', now);
    })
    .update({ ends_at: endsAt, updated_at: tx.fn.now() })
    .returning<{ id: string }[]>('id');
  if (ended === undefined) return false;
  await record({
    place: officeAsAWhole(acting.campusId),
    recordType: 'role',
    recordId: found.id,
    change: {
      before: { endsAt: found.ends_at?.toISOString() ?? null },
      after: { endsAt: endsAt.toISOString() },
      userId: found.user_id,
      role: found.role,
      businessId: found.business_id,
    },
  });
  return true;
}
