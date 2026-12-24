import { z } from 'zod';
import type { Knex } from 'knex';
import type { ZodType } from 'zod';
import type { Grant, Place } from '../access';
import { Refusal } from '../http/errors';

/**
 * Settings (law 7): every number a rule uses is a setting, with its history. None lives in the code.
 *
 * The code knows only what settings there are: a key, a name a person reads, and the kind of value.
 * The values are rows of `office.setting_values`. Changing a setting adds a row; nothing is written
 * over. The value that applies at a moment is the newest one that has begun by then: the office's own
 * if it has one, or else the one for the whole campus. If there is none, the setting is "not set", and
 * the rule that needs it must wait: it never falls back on a number in the program.
 */
export interface SettingDefinition<T = unknown> {
  /** The name a person reads. */
  label: string;
  /** The kind of value it takes. */
  value: ZodType<T>;
}

export interface Settings<D extends Record<string, SettingDefinition>> {
  readonly definitions: Readonly<D>;
}

type ValueOf<D, K extends keyof D> = D[K] extends SettingDefinition<infer T> ? T : never;

const KEY = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)*$/;

/** Checks the list of settings and makes it. A slip in a key is found when the server starts. */
export function defineSettings<D extends Record<string, SettingDefinition>>(
  definitions: D,
): Settings<D> {
  const problems: string[] = [];
  for (const [key, definition] of Object.entries(definitions)) {
    if (!KEY.test(key)) {
      problems.push(
        `The setting "${key}" must be written in lower-case words joined by dots, like "variance.tolerance_percent".`,
      );
    }
    if (definition.label.trim() === '') {
      problems.push(`The setting "${key}" has no name for a person to read.`);
    }
  }
  if (problems.length > 0) {
    throw new Error(`The list of settings is not right:\n- ${problems.join('\n- ')}`);
  }
  return Object.freeze({ definitions: Object.freeze({ ...definitions }) });
}

/** Office's own settings. Step 1.2 registers the thirteen of BRD section 8; each later step adds its own. */
export const OFFICE_SETTINGS = defineSettings({
  'edit.visit_hours': {
    label:
      'Hours after "Open in Word" that a save in Word still belongs to that person (default 8)',
    value: z.number().int().min(1).max(24),
  },
  'ai.confidential': {
    label: 'May the AI read papers of the Confidential room (default no)',
    value: z.boolean(),
  },
  'ai.web_with_paper': {
    label:
      'May the paper’s words go to the AI company with a web or deep research question (default no: only the question goes)',
    value: z.boolean(),
  },
  'ai.web_searches': {
    label: 'How many web searches the AI may make for one quick research question (default 5)',
    value: z.number().int().min(1).max(20),
  },
  'ai.deep_searches': {
    label: 'How many web searches the AI may make for one deep research question (default 20)',
    value: z.number().int().min(1).max(100),
  },
  'signin.reset_minutes': {
    label:
      'How many minutes a mailed "choose a new password" link works for (default 30; it works once)',
    value: z.number().int().min(5).max(1440),
  },
  'signin.first_password_days': {
    label:
      'How many days a first password (given or mailed) works for before it is used (default 7)',
    value: z.number().int().min(1).max(90),
  },
  'mail.most_mb': {
    label: 'The largest file, in MB, that is sent by mail through Power Automate (default 20)',
    value: z.number().int().min(1).max(100),
  },
  'share.reasons': {
    label:
      'The reasons a person picks from when a paper is downloaded, printed or shared (Batch 19)',
    value: z
      .array(z.string().trim().min(2).max(60))
      .min(1)
      .max(20)
      .refine((list) => new Set(list.map((each) => each.toLowerCase())).size === list.length, {
        message: 'Each reason once.',
      }),
  },
  'ai.most_level': {
    label:
      'The highest AI level people may pick: 1 Low, 2 Medium, 3 Top, 4 Topmost (default 3, Top)',
    value: z.number().int().min(1).max(4),
  },
  'ai.daily_per_person': {
    label: 'How many times one person may use the AI in a day (default 150)',
    value: z.number().int().min(1).max(10_000),
  },
  'ai.monthly_office': {
    label: 'How many times the whole office may use the AI in a month (default 4,000)',
    value: z.number().int().min(1).max(1_000_000),
  },
  'voice.most_minutes': {
    label: 'The longest voice note, in minutes (default 5)',
    value: z.number().int().min(1).max(15),
  },
  'assistant.monthly_rupees': {
    label:
      'How many rupees the Assistant may spend on the AI company in a month, for the whole office (default ₹2,000)',
    value: z.number().int().min(0).max(10_00_000),
  },
  'ai.rupees_per_dollar': {
    label: 'Rupees to one US dollar, to count what the AI costs (default 88)',
    value: z.number().int().min(50).max(200),
  },
  'files.read_seconds': {
    label:
      'How many seconds of each minute the server spends reading the words of new files, so they can be searched (default 30)',
    value: z.number().int().min(5).max(50),
  },
});

/** The reasons offered when nobody has set the list. */
export const DEFAULT_REASONS = [
  'To the bank',
  'For signature',
  'For the Chairman',
  'To a government office',
  'To a vendor or contractor',
  'For a meeting',
  'For our records',
  'Other',
] as const;

/** The value each Office setting takes when nobody has set it. */
export const SETTING_DEFAULTS = {
  'edit.visit_hours': 8,
  'ai.confidential': false,
  'mail.most_mb': 20,
  'signin.reset_minutes': 30,
  'signin.first_password_days': 7,
  'ai.web_with_paper': false,
  'ai.web_searches': 5,
  'ai.deep_searches': 20,
  'share.reasons': [...DEFAULT_REASONS],
  'voice.most_minutes': 5,
  'ai.most_level': 3,
  'ai.daily_per_person': 150,
  'ai.monthly_office': 4000,
  'files.read_seconds': 30,
  'assistant.monthly_rupees': 2000,
  'ai.rupees_per_dollar': 88,
} as const;

const values = (tx: Knex.Transaction) => tx.withSchema('office').table('setting_values');

/**
 * The value of a setting at a place, at a moment. Gives nothing when it was never set there.
 * For the campus as a whole (`businessId` empty), only a value set for the whole campus counts.
 */
export async function readSetting<
  D extends Record<string, SettingDefinition>,
  K extends keyof D & string,
>(
  tx: Knex.Transaction,
  settings: Settings<D>,
  key: K,
  place: Place,
  at: Date,
): Promise<ValueOf<D, K> | undefined> {
  const found = await values(tx)
    .where({ campus_id: place.campusId, key })
    .andWhere('effective_from', '<=', at)
    .andWhere((scope) => {
      void scope.whereNull('business_id');
      if (place.businessId !== null) void scope.orWhere('business_id', place.businessId);
    })
    // The office's own value first; then the newest that has begun; of two for the same moment, the one set last.
    .orderByRaw('(business_id is not null) desc, effective_from desc, seq desc')
    .first<{ value: unknown } | undefined>('value');
  if (found === undefined) return undefined;

  const definition = settings.definitions[key];
  const read = definition?.value.safeParse(found.value);
  if (read === undefined || !read.success) {
    // A stored value that the setting no longer takes is never guessed at.
    throw new Error(
      `The stored value of the setting "${key}" is not of the kind the setting takes.`,
    );
  }
  return read.data as ValueOf<D, K>;
}

export interface SettingChange<
  D extends Record<string, SettingDefinition>,
  K extends keyof D & string,
> {
  key: K;
  /** Where the value is to hold: one office, or the whole campus. */
  place: Place;
  value: ValueOf<D, K>;
  /** From when it holds. Never before the moment it is set: the past is not rewritten. */
  effectiveFrom: Date;
  orgId: string;
  setBy: string;
  /** The moment it is set, by Office's clock. */
  setAt: Date;
  /** The role it is set as. */
  as: Grant;
}

/**
 * Sets a new value for a setting: one more row, beside the old ones.
 * Gives back the value that held there until now and the new one, for the history of the act.
 * The caller is an act: it has already asked whether the person may, and it writes the history row.
 */
export async function changeSetting<
  D extends Record<string, SettingDefinition>,
  K extends keyof D & string,
>(
  tx: Knex.Transaction,
  settings: Settings<D>,
  change: SettingChange<D, K>,
): Promise<{ id: string; before: ValueOf<D, K> | undefined; after: ValueOf<D, K> }> {
  const definition = settings.definitions[change.key];
  if (definition === undefined) throw new Error(`There is no setting "${change.key}".`);
  const after = definition.value.parse(change.value) as ValueOf<D, K>;
  if (change.effectiveFrom.getTime() < change.setAt.getTime()) {
    throw new Refusal(
      400,
      'INVALID_INPUT',
      'A setting can change from now on, not in the past. Give a moment that has not passed.',
    );
  }

  const before = await readSetting(tx, settings, change.key, change.place, change.effectiveFrom);
  const [made] = await values(tx)
    .insert({
      org_id: change.orgId,
      campus_id: change.place.campusId,
      business_id: change.place.businessId,
      key: change.key,
      value: JSON.stringify(after),
      effective_from: change.effectiveFrom,
      set_at: change.setAt,
      set_by: change.setBy,
      role: change.as.role,
      assignment_id: change.as.assignmentId,
    })
    .returning<{ id: string }[]>('id');
  if (made === undefined) throw new Error('The value of the setting was not written.');

  return { id: made.id, before, after };
}
