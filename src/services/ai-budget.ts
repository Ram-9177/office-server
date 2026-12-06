import type { Knex } from 'knex';
import { Refusal } from '../http/errors';
import { OFFICE_SETTINGS, readSetting, SETTING_DEFAULTS } from './settings';

/**
 * The AI budget (Batch 21, Sri's check, point 12: "usage caps so one user cannot drain your AI
 * budget"). Every time a person uses the AI it is counted: at most `ai.daily_per_person` a day for one
 * person, and `ai.monthly_office` a month for the whole office, both settings of the admin's. Days and
 * months are India's. The app's own work done by itself (summaries, tags of a new version) is not a
 * person's and is not counted against anyone; it always uses the cheapest model.
 */
export interface AiSpender {
  userId: string;
  orgId: string;
  campusId: string;
  at: Date;
  /** What it was used for, in a word: ask, improve, voice. */
  what: string;
}

const uses = (tx: Knex.Transaction) => tx.withSchema('office').table('ai_uses');

export async function spendAi(tx: Knex.Transaction, who: AiSpender, model: string): Promise<void> {
  const at = { campusId: who.campusId, businessId: null };
  const perPerson =
    (await readSetting(tx, OFFICE_SETTINGS, 'ai.daily_per_person', at, who.at)) ??
    SETTING_DEFAULTS['ai.daily_per_person'];
  const perMonth =
    (await readSetting(tx, OFFICE_SETTINGS, 'ai.monthly_office', at, who.at)) ??
    SETTING_DEFAULTS['ai.monthly_office'];
  const since = (unit: 'day' | 'month') =>
    tx.raw(
      `(date_trunc('${unit}', ?::timestamptz at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata')`,
      [who.at.toISOString()],
    );
  const today = await uses(tx)
    .where('user_id', who.userId)
    .where('created_at', '>=', since('day'))
    .count<{ n: string }[]>('id as n');
  if (Number(today[0]?.n ?? 0) >= perPerson) {
    throw new Refusal(
      429,
      'AI_DAILY_LIMIT',
      `You have used the AI ${perPerson} times today, the most the office allows one person. It opens again tomorrow; the admin can raise the limit in Settings.`,
    );
  }
  const month = await uses(tx)
    .where('campus_id', who.campusId)
    .where('created_at', '>=', since('month'))
    .count<{ n: string }[]>('id as n');
  if (Number(month[0]?.n ?? 0) >= perMonth) {
    throw new Refusal(
      429,
      'AI_MONTHLY_LIMIT',
      `The office has used the AI ${perMonth} times this month, the most the admin allows. It opens again next month; the admin can raise the limit in Settings.`,
    );
  }
  await uses(tx).insert({
    org_id: who.orgId,
    campus_id: who.campusId,
    user_id: who.userId,
    what: who.what.slice(0, 40),
    model: model.slice(0, 120),
    created_at: who.at,
    updated_at: who.at,
  });
}
