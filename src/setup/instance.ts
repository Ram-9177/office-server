import type { Knex } from 'knex';
import { SCHEMA } from '../db/knex';

/**
 * Which office this server serves, as the first-visit setup wrote it (Batch 16). One row, written
 * once; outside row-level security because the sign-in needs it before anyone has a pass.
 */
export interface Instance {
  orgId: string;
  campusId: string;
  officeName: string;
  setUpAt: Date;
}
interface InstanceRow {
  org_id: string;
  campus_id: string;
  office_name: string;
  set_up_at: Date;
}

export const instanceTable = (db: Knex | Knex.Transaction) =>
  db.withSchema(SCHEMA).table<InstanceRow>('instance');

/** The office once it is set up. Read again until it is; then kept, since it never changes. */
export function instanceReader(db: Knex): () => Promise<Instance | undefined> {
  let found: Instance | undefined;
  return async () => {
    if (found !== undefined) return found;
    const row = await instanceTable(db).first<InstanceRow | undefined>();
    if (row !== undefined) {
      found = {
        orgId: row.org_id,
        campusId: row.campus_id,
        officeName: row.office_name,
        setUpAt: row.set_up_at,
      };
    }
    return found;
  };
}
