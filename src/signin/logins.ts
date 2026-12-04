import type { Knex } from 'knex';

/** A login, as the table holds it. The password is never here: only its hash. */
export interface LoginRow {
  id: string;
  org_id: string;
  campus_id: string;
  user_id: string;
  login: string;
  password_hash: string;
  must_change: boolean;
  totp_secret: string | null;
  totp_pending: string | null;
  totp_last_step: string | null;
  failed: number;
  locked_until: Date | null;
  off_at: Date | null;
  off_by: string | null;
  password_set_at: Date;
  last_sign_in_at: Date | null;
}

export const logins = (tx: Knex.Transaction) => tx.withSchema('office').table('logins');

/** After this many wrong tries in a row, a login rests. */
export const TRIES = 5;
/** How long it rests, in minutes. */
export const REST_MINUTES = 15;

export const locked = (row: Pick<LoginRow, 'locked_until'>, at: Date): boolean =>
  row.locked_until !== null && row.locked_until > at;

/** A login as a screen is given it: never its hash, never its authenticator key. */
export const showLogin = (
  row: LoginRow & { person_name?: string | null },
  at: Date,
): Record<string, unknown> => ({
  id: row.id,
  person: { id: row.user_id, name: row.person_name ?? null },
  login: row.login,
  mustChange: row.must_change,
  authenticator: row.totp_secret !== null ? 'on' : row.totp_pending !== null ? 'pending' : 'off',
  locked: locked(row, at),
  lockedUntil: locked(row, at) ? row.locked_until?.toISOString() : null,
  off: row.off_at !== null,
  passwordSetAt: row.password_set_at.toISOString(),
  lastSignInAt: row.last_sign_in_at?.toISOString() ?? null,
});

export async function logSignIn(
  tx: Knex.Transaction,
  office: { orgId: string; campusId: string },
  loginId: string | null,
  at: Date,
  ok: boolean,
  reason: string,
): Promise<void> {
  await tx.withSchema('office').table('sign_ins').insert({
    org_id: office.orgId,
    campus_id: office.campusId,
    login_id: loginId,
    at,
    ok,
    reason,
  });
}

/** A login name as it is kept: small letters, with no space around it. */
export const plainLogin = (typed: string): string => typed.trim().toLowerCase();
