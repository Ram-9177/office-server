import type { Knex } from 'knex';
import { Refusal } from '../http/errors';
import { withinSight, type ArrivalRow } from '../services/arrivals';

export const arrivals = (tx: Knex.Transaction) => tx.withSchema('office').table('arrivals');

export async function waitingArrival(
  tx: Knex.Transaction,
  id: string,
  campusId: string,
  userId: string,
  whole: boolean,
): Promise<ArrivalRow> {
  const found = await arrivals(tx)
    .where({ id, campus_id: campusId })
    .forUpdate()
    .first<ArrivalRow | undefined>();
  if (found === undefined || !withinSight(found, userId, whole)) {
    throw new Refusal(404, 'NOT_FOUND', 'There is no such file in the Inbox.');
  }
  if (found.state !== 'waiting') {
    throw new Refusal(409, 'ALREADY_DONE', 'This file is no longer waiting in the Inbox.');
  }
  return found;
}
