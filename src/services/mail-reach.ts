import type { Knex } from 'knex';
import type { RouteAccess } from '../http/route';
import type { MailReader } from '../mail';
import { businesses, officeAsAWhole } from './businesses';
import { withinReach } from './reach';

/** The person as a reader of mail: who they are, the Chairman's trust, and the Businesses they reach. */
export async function mailReaderOf(
  tx: Knex.Transaction,
  user: { userId: string; campusId: string },
  access: Pick<RouteAccess, 'reachIn' | 'may'>,
): Promise<MailReader> {
  const office = officeAsAWhole(user.campusId);
  const within = await withinReach(
    businesses(tx).where('campus_id', user.campusId),
    access.reachIn(user.campusId),
    'id',
    'limited',
  ).select<{ id: string }[]>('id');
  return {
    userId: user.userId,
    seesChairman: access.may('office.mail.chairman', office),
    office: access.may('office.mail.view', office),
    businessIds: within.map((each) => each.id),
  };
}
