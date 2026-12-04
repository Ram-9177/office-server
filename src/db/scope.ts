import type { Knex } from 'knex';

/**
 * Whose rows a transaction may see and write: one organisation, and one, several or all of its campuses.
 * It comes from the pass of the person who is calling. `PassUser` has exactly these fields.
 */
export interface Scope {
  orgId: string;
  campusId: string;
  campusScope: 'SINGLE' | 'PARTIAL' | 'ALL';
  /** The campuses a PARTIAL scope names. Empty for the other two. */
  allowedCampuses: readonly string[];
}

/**
 * Sets the four values the database's row-level security reads, for this transaction only.
 * They end with the transaction, so they can never reach the next request on the same connection.
 */
export async function setScope(trx: Knex.Transaction, scope: Scope): Promise<void> {
  await trx.raw(
    `select set_config('app.org_id', ?, true),
            set_config('app.campus_id', ?, true),
            set_config('app.campus_scope', ?, true),
            set_config('app.allowed_campuses', ?, true)`,
    [scope.orgId, scope.campusId, scope.campusScope, scope.allowedCampuses.join(',')],
  );
}

/**
 * One transaction, inside one scope: open it, set the scope, do the work, commit.
 * If anything fails, everything the work did is rolled back, and the failure is passed on.
 */
export function inScope<T>(
  db: Knex,
  scope: Scope,
  work: (trx: Knex.Transaction) => Promise<T>,
): Promise<T> {
  return db.transaction(async (trx) => {
    await setScope(trx, scope);
    return work(trx);
  });
}
