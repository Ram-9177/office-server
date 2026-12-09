import type { Knex } from 'knex';
import { connectionOf, outboundFetch, secretOf } from '../connections/store';

/**
 * A plain notice from the office mailbox, through the Power Automate flow the admin connected (Batch 17):
 * a login given, a password reset. It carries no attachment (`attachment: null`, `kind: "notice"`), so
 * the flow sends it as it is. The words are never written in a log: they may hold a first password.
 */
export interface Notice {
  to: string;
  subject: string;
  body: string;
}

export type Sent = { sent: true } | { sent: false; problem: string };

export async function sendNotice(
  tx: Knex.Transaction,
  campusId: string,
  notice: Notice,
): Promise<Sent> {
  const flow = await connectionOf(tx, campusId, 'flow');
  const address = secretOf(flow);
  if (flow?.enabled !== true || address === undefined) {
    return { sent: false, problem: 'mail is not connected (Admin → Connections, Power Automate)' };
  }
  try {
    const answer = await outboundFetch(address, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ kind: 'notice', ...notice, attachment: null }),
    });
    return answer.ok
      ? { sent: true }
      : { sent: false, problem: `the mail flow answered ${answer.status}` };
  } catch {
    return { sent: false, problem: 'the mail flow could not be reached' };
  }
}
