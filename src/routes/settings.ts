import { z } from 'zod';
import { Refusal } from '../http/errors';
import { route, type RouteDefinition } from '../http/route';
import { officeAsAWhole } from '../services/businesses';
import {
  OFFICE_SETTINGS,
  SETTING_DEFAULTS,
  changeSetting,
  readSetting,
} from '../services/settings';

/**
 * The office's settings on a screen (law 10, Batch 17): every limit and choice a rule uses, its value
 * now, and the value it takes when nobody has set it. Only the admin changes them. A change is one
 * more row beside the old ones, from now on, and a line in the history.
 */
type Key = keyof typeof OFFICE_SETTINGS.definitions;
const KEYS = Object.keys(OFFICE_SETTINGS.definitions) as Key[];

export const SETTINGS_ROUTES: RouteDefinition[] = [
  route({
    method: 'get',
    path: '/settings',
    permission: 'office.setting.manage',
    kind: 'read',
    async work({ tx, user, now, access }) {
      const office = officeAsAWhole(user.campusId);
      access.requireAt(office);
      const rows = [];
      for (const key of KEYS) {
        const set = await readSetting(tx, OFFICE_SETTINGS, key, office, now);
        const usual = SETTING_DEFAULTS[key];
        rows.push({
          key,
          label: OFFICE_SETTINGS.definitions[key].label,
          kind: typeof usual === 'boolean' ? 'yes-no' : Array.isArray(usual) ? 'list' : 'number',
          value: set ?? usual,
          usual,
          set: set !== undefined,
        });
      }
      return { status: 200, body: { rows } };
    },
  }),

  route({
    method: 'put',
    path: '/settings/:key',
    permission: 'office.setting.manage',
    kind: 'act',
    input: {
      params: z.object({
        key: z.enum(KEYS as [Key, ...Key[]], { error: 'There is no such setting.' }),
      }),
      body: z.strictObject({
        value: z.union([z.number(), z.boolean(), z.array(z.string().max(200)).max(50)]),
      }),
    },
    async work({ tx, user, now, params, body, access, record, actingAt, unchanged }) {
      const office = officeAsAWhole(user.campusId);
      access.requireAt(office);
      const checked = OFFICE_SETTINGS.definitions[params.key].value.safeParse(body.value);
      if (!checked.success) {
        throw new Refusal(
          400,
          'NOT_ALLOWED_VALUE',
          `That value is not allowed for “${OFFICE_SETTINGS.definitions[params.key].label}”.`,
        );
      }
      const before = await readSetting(tx, OFFICE_SETTINGS, params.key, office, now);
      if (JSON.stringify(before) === JSON.stringify(checked.data)) {
        unchanged();
        return { status: 200, body: { key: params.key, value: checked.data } };
      }
      const made = await changeSetting(tx, OFFICE_SETTINGS, {
        key: params.key,
        place: office,
        value: checked.data,
        effectiveFrom: now,
        orgId: user.orgId,
        setBy: user.userId,
        setAt: now,
        as: actingAt(office),
      });
      await record({
        place: office,
        recordType: 'setting',
        recordId: made.id,
        change: {
          key: params.key,
          before: before ?? SETTING_DEFAULTS[params.key],
          after: checked.data,
        },
      });
      return { status: 200, body: { key: params.key, value: checked.data } };
    },
  }),
];
