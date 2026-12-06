import type { Knex } from 'knex';
import { z } from 'zod';
import { Refusal } from '../http/errors';
import { OFFICE_SETTINGS, readSetting, SETTING_DEFAULTS } from './settings';

/**
 * Why a paper leaves (Batch 19, Sri, 6 December: "whenever they download or share, the reason"). Every
 * download, print, mail and share names one reason from the office's list, and a short note in the
 * person's words. Both go into the history with the act, so the office can always say who took which
 * paper out, and why.
 */
export const reasonInput = z.strictObject(
  {
    pick: z
      .string({ error: 'Pick why the paper is going out.' })
      .trim()
      .min(1, { error: 'Pick why the paper is going out.' })
      .max(60),
    note: z
      .string({ error: 'Write a short note: to whom, or for what.' })
      .trim()
      .min(3, { error: 'Write a short note: to whom, or for what.' })
      .max(300, { error: 'Keep the note under 300 letters.' }),
  },
  { error: 'Pick why the paper is going out, and write a short note.' },
);
export type Reason = z.infer<typeof reasonInput>;

/** The office's list of reasons at this moment. */
export async function reasonsOf(tx: Knex.Transaction, campusId: string, at: Date) {
  return (
    (await readSetting(
      tx,
      OFFICE_SETTINGS,
      'share.reasons',
      { campusId, businessId: null },
      at,
    )) ?? [...SETTING_DEFAULTS['share.reasons']]
  );
}

/** The reason as it is kept: the office's own wording of the pick, and the note. Refused if not on the list. */
export async function checkedReason(
  tx: Knex.Transaction,
  campusId: string,
  at: Date,
  reason: Reason,
): Promise<Reason> {
  const list = await reasonsOf(tx, campusId, at);
  const found = list.find((each) => each.toLowerCase() === reason.pick.toLowerCase());
  if (found === undefined) {
    throw new Refusal(400, 'NO_SUCH_REASON', 'Pick a reason from the list.');
  }
  return { pick: found, note: reason.note };
}
