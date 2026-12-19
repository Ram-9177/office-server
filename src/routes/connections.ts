import type { Knex } from 'knex';
import { z } from 'zod';
import { aiCompleter, DEFAULT_MODEL, listModels, type AiModel } from '../ai';
import { createMicrosoftTokenProvider, externalApiHeaders } from '../auth/external';
import {
  AI_PROVIDERS,
  connectionOf,
  connections,
  forgetConnection,
  outboundFetch,
  sealed,
  secretOf,
  showConnection,
  type AiProvider,
  type ConnectionKind,
  type ConnectionRow,
} from '../connections/store';
import { GRAPH, MICROSOFT_SIGN_IN } from '../connections/vault';
import { Refusal } from '../http/errors';
import { route, type RouteDefinition } from '../http/route';
import { Secret } from '../secret';
import { officeAsAWhole } from '../services/businesses';
import { dayOnly } from '../services/documents';

/**
 * Admin → Connections (Batch 16, Sri: "like the Claude API: paste, on and off").
 *
 * An admin pastes a key; it is sealed at once and never shown again, only its last four letters.
 * Anything changed makes the connection untested; it can be switched on only after a test passes.
 * Every change, test and switch is in the history, without the key.
 */
const PERMISSION = 'office.connection.manage';
const PROVIDER_NAME: Record<AiProvider, string> = {
  claude: 'Claude',
  openai: 'OpenAI',
  gemini: 'Gemini',
};

const kindParam = z.strictObject({
  kind: z.enum(['microsoft', 'ai', 'flow'], { error: 'Connections are microsoft, ai or flow.' }),
});
const anId = (what: string) =>
  z.uuid({ error: `The ${what} is a long id with dashes, as Microsoft shows it.` });
const pastedKey = (what: string) =>
  z
    .string()
    .trim()
    .min(10, { error: `Paste the whole ${what}.` })
    .max(400, { error: `That is longer than any ${what}.` });

async function rowFor(
  tx: Knex.Transaction,
  user: { orgId: string; campusId: string },
  kind: ConnectionKind,
): Promise<ConnectionRow> {
  const found = await connections(tx)
    .where({ campus_id: user.campusId, kind })
    .forUpdate()
    .first<ConnectionRow | undefined>();
  if (found !== undefined) return found;
  const [made] = await connections(tx)
    .insert({ org_id: user.orgId, campus_id: user.campusId, kind })
    .returning<ConnectionRow[]>('*');
  if (made === undefined) throw new Error('The connection was not written.');
  return made;
}

/** Saves a change. Anything changed waits for a new test before it can be switched on again. */
async function change(
  tx: Knex.Transaction,
  row: ConnectionRow,
  values: Partial<ConnectionRow>,
  userId: string,
  retest = true,
): Promise<ConnectionRow> {
  const [saved] = await connections(tx)
    .where('id', row.id)
    .update({
      ...values,
      ...(values.settings === undefined
        ? {}
        : { settings: JSON.stringify(values.settings) as never }),
      ...(retest ? { check_ok: null, checked_at: null, check_message: null, enabled: false } : {}),
      updated_by: userId,
      updated_at: tx.fn.now() as never,
    })
    .returning<ConnectionRow[]>('*');
  if (saved === undefined) throw new Error('The connection was not saved.');
  forgetConnection(row.campus_id, row.kind);
  return saved;
}

/** Microsoft's sign-in for the office's pasted app. */
function microsoftToken(row: ConnectionRow): () => Promise<string> {
  const secret = secretOf(row);
  const { tenantId, clientId } = row.settings;
  if (row.secret_sealed === null || tenantId === undefined || clientId === undefined) {
    throw new Refusal(
      409,
      'NOT_READY',
      'Paste the tenant id, the client id and the client secret first.',
    );
  }
  if (secret === undefined) {
    throw new Refusal(
      409,
      'KEY_NOT_OPENED',
      'The secret cannot be opened on this server. Paste it again.',
    );
  }
  return createMicrosoftTokenProvider(
    { tenantId, clientId, clientSecret: new Secret(secret), authBaseUrl: MICROSOFT_SIGN_IN },
    outboundFetch,
  );
}

const MICROSOFT_REFUSED =
  'Microsoft refused the tenant id, the client id or the secret. Check them, and paste the secret again.';

async function graph<T>(token: () => Promise<string>, address: string): Promise<T> {
  let accessToken: string;
  try {
    accessToken = await token();
  } catch {
    throw new Refusal(400, 'MICROSOFT_REFUSED', MICROSOFT_REFUSED);
  }
  const res = await outboundFetch(`${GRAPH}${address}`, {
    headers: externalApiHeaders(accessToken),
  });
  if (res.status === 403) {
    throw new Refusal(
      400,
      'MICROSOFT_FORBIDS',
      'Microsoft says this app may not open that site. Give the app its permission to the site, as the Microsoft setup page says.',
    );
  }
  if (res.status === 404) {
    throw new Refusal(404, 'NOT_IN_MICROSOFT', 'Microsoft has nothing at that address.');
  }
  if (!res.ok) {
    throw new Refusal(
      502,
      'MICROSOFT_AWAY',
      `Microsoft did not answer as it should (${res.status}). Try again in a minute.`,
    );
  }
  return (await res.json()) as T;
}

interface Drive {
  id: string;
  name: string;
}

async function librariesOf(token: () => Promise<string>, siteId: string): Promise<Drive[]> {
  const found = await graph<{ value?: Drive[] }>(
    token,
    `/sites/${encodeURIComponent(siteId)}/drives?$select=id,name`,
  );
  return (found.value ?? []).map((each) => ({ id: each.id, name: each.name }));
}

async function testMicrosoft(row: ConnectionRow): Promise<{ ok: boolean; message: string }> {
  try {
    const token = microsoftToken(row);
    const driveId = row.settings.driveId;
    if (driveId === undefined) {
      await token().catch(() => {
        throw new Refusal(400, 'MICROSOFT_REFUSED', MICROSOFT_REFUSED);
      });
      return { ok: false, message: 'The keys work. Now pick the site and its library.' };
    }
    const drive = await graph<Drive>(
      token,
      `/drives/${encodeURIComponent(driveId)}?$select=id,name`,
    );
    return { ok: true, message: `Connected to the library "${drive.name}".` };
  } catch (err) {
    if (err instanceof Refusal) return { ok: false, message: err.message };
    return { ok: false, message: 'Microsoft could not be reached. Try again in a minute.' };
  }
}

/**
 * A Power Automate flow's address (Batch 17): an https address of Microsoft's flow service, with the
 * flow's own signature in it. It is kept sealed like a key and never shown again.
 */
export const FLOW_ADDRESS =
  /^https:\/\/([a-z0-9-]+\.)+(logic\.azure\.com|powerplatform\.com|powerautomate\.com)(:443)?\/[^\s]*$/i;

async function testFlow(row: ConnectionRow): Promise<{ ok: boolean; message: string }> {
  const address = secretOf(row);
  if (row.secret_sealed === null) return { ok: false, message: 'Paste the flow’s address first.' };
  if (address === undefined)
    return { ok: false, message: 'The address cannot be opened on this server. Paste it again.' };
  try {
    const res = await outboundFetch(address, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ kind: 'test', subject: 'A test from the Chairman’s Office app' }),
    });
    return res.ok
      ? { ok: true, message: 'The flow answered. Mail can be sent through it.' }
      : {
          ok: false,
          message: `The flow answered ${res.status}. Check that it is switched on in Power Automate.`,
        };
  } catch {
    return { ok: false, message: 'The flow could not be reached. Check the address.' };
  }
}

async function testAi(
  row: ConnectionRow,
): Promise<{ ok: boolean; message: string; models?: AiModel[] }> {
  const provider = row.settings.provider;
  const secret = secretOf(row);
  if (provider === undefined || row.secret_sealed === null) {
    return { ok: false, message: 'Pick the provider and paste the key first.' };
  }
  if (secret === undefined) {
    return { ok: false, message: 'The key cannot be opened on this server. Paste it again.' };
  }
  const model = row.settings.model ?? DEFAULT_MODEL[provider];
  try {
    const answer = await aiCompleter(
      { provider, model, apiKey: new Secret(secret) },
      outboundFetch,
    )('Answer with the single word OK.', 'Are you there?');
    return answer === ''
      ? {
          ok: false,
          message: `${PROVIDER_NAME[provider]} answered with nothing. Check the model name.`,
        }
      : {
          ok: true,
          message: `Connected to ${PROVIDER_NAME[provider]} (${model}).`,
          // The models this key may use, read now from the company itself (Batch 18).
          models: await listModels(
            { provider, model, apiKey: new Secret(secret) },
            outboundFetch,
          ).catch(() => undefined),
        };
  } catch (err) {
    const words = err instanceof Error ? err.message : '';
    const status = /status (\d+)/.exec(words)?.[1];
    // The company's own sentence, already cut short and with no key in it (`refusal` in src/ai).
    const said = / It said: (.*)$/.exec(words)?.[1] ?? '';
    if (status === '401' || status === '403') {
      return { ok: false, message: `${PROVIDER_NAME[provider]} refused the key. Paste it again.` };
    }
    // Only a model it cannot find is called an unknown model: Claude answers 400 for many other
    // reasons (16 Dec 2026: a setting newer models refuse was shown as an unknown model).
    if (
      status === '404' ||
      /not[_ ]found|does not exist|unknown model|invalid model|^model: /i.test(said)
    ) {
      return {
        ok: false,
        message: `${PROVIDER_NAME[provider]} does not know the model "${model}".`,
      };
    }
    if (status !== undefined && said !== '') {
      return {
        ok: false,
        message: `${PROVIDER_NAME[provider]} refused the test (${status}). It said: ${said}`,
      };
    }
    return {
      ok: false,
      message: `${PROVIDER_NAME[provider]} did not answer${status === undefined ? '' : ` (${status})`}. Try again in a minute.`,
    };
  }
}

export const CONNECTION_ROUTES: readonly RouteDefinition[] = [
  route({
    method: 'get',
    path: '/connections',
    permission: PERMISSION,
    kind: 'read',
    async work({ tx, user, now, access }) {
      access.requireAt(officeAsAWhole(user.campusId));
      const [microsoft, ai, flow] = await Promise.all([
        connectionOf(tx, user.campusId, 'microsoft'),
        connectionOf(tx, user.campusId, 'ai'),
        connectionOf(tx, user.campusId, 'flow'),
      ]);
      return {
        status: 200,
        body: {
          microsoft: showConnection(microsoft, 'microsoft', now),
          ai: showConnection(ai, 'ai', now),
          flow: showConnection(flow, 'flow', now),
          providers: AI_PROVIDERS.map((key) => ({
            key,
            name: PROVIDER_NAME[key],
            defaultModel: DEFAULT_MODEL[key],
          })),
        },
      };
    },
  }),

  route({
    method: 'put',
    path: '/connections/microsoft',
    permission: PERMISSION,
    kind: 'act',
    input: {
      body: z.strictObject({
        tenantId: anId('tenant id').optional(),
        clientId: anId('client id').optional(),
        clientSecret: pastedKey('client secret').optional(),
        secretExpiresOn: z.iso
          .date({ error: 'Give the date the secret expires, like 2028-12-05.' })
          .nullable()
          .optional(),
      }),
    },
    async work({ tx, user, now, body, access, record }) {
      const office = officeAsAWhole(user.campusId);
      access.requireAt(office);
      const row = await rowFor(tx, user, 'microsoft');
      const settings = {
        ...row.settings,
        ...(body.tenantId === undefined ? {} : { tenantId: body.tenantId }),
        ...(body.clientId === undefined ? {} : { clientId: body.clientId }),
      };
      const saved = await change(
        tx,
        row,
        {
          settings,
          ...(body.clientSecret === undefined ? {} : sealed(body.clientSecret, now)),
          ...(body.secretExpiresOn === undefined
            ? {}
            : { secret_expires_on: body.secretExpiresOn }),
        },
        user.userId,
      );
      await record({
        place: office,
        recordType: 'connection',
        recordId: saved.id,
        change: {
          kind: 'microsoft',
          after: {
            tenantId: settings.tenantId ?? null,
            clientId: settings.clientId ?? null,
            secret:
              body.clientSecret === undefined ? 'kept' : `pasted, ends ${saved.secret_hint ?? ''}`,
            secretExpiresOn: dayOnly(saved.secret_expires_on),
          },
        },
      });
      return { status: 200, body: showConnection(saved, 'microsoft', now) };
    },
  }),

  route({
    method: 'post',
    path: '/connections/microsoft/site',
    permission: PERMISSION,
    kind: 'act',
    input: {
      body: z.strictObject({
        siteUrl: z
          .url({
            error:
              'Paste the site’s address, like https://smru.sharepoint.com/sites/ChairmanOffice.',
          })
          .refine(
            (address) =>
              /^https:\/\/[a-z0-9-]+\.sharepoint\.com\/(sites|teams)\/[^/?#]+/i.test(address),
            {
              error:
                'Paste the site’s address, like https://smru.sharepoint.com/sites/ChairmanOffice.',
            },
          ),
      }),
    },
    async work({ tx, user, now, body, access, record }) {
      const office = officeAsAWhole(user.campusId);
      access.requireAt(office);
      const row = await rowFor(tx, user, 'microsoft');
      const address = new URL(body.siteUrl);
      const sitePath = address.pathname.split('/').slice(0, 3).join('/');
      const token = microsoftToken(row);
      const site = await graph<{ id: string; displayName?: string; name?: string }>(
        token,
        `/sites/${address.hostname}:${sitePath}?$select=id,displayName,name`,
      );
      const libraries = await librariesOf(token, site.id);
      const siteName = site.displayName ?? site.name ?? sitePath;
      // A new site: its library is picked again.
      const rest = { ...row.settings };
      delete rest.driveId;
      delete rest.driveName;
      delete rest.account;
      const saved = await change(
        tx,
        row,
        {
          settings: {
            ...rest,
            siteUrl: `https://${address.hostname}${sitePath}`,
            siteId: site.id,
            siteName,
          },
        },
        user.userId,
      );
      await record({
        place: office,
        recordType: 'connection',
        recordId: saved.id,
        change: { kind: 'microsoft', after: { site: siteName } },
      });
      return {
        status: 200,
        body: { connection: showConnection(saved, 'microsoft', now), libraries },
      };
    },
  }),

  // The office account's own OneDrive, in place of a SharePoint library (Batch 17, Sri: "save in the
  // OneDrive of the office account only"). The admin types the account's work mail; Microsoft gives its drive.
  route({
    method: 'put',
    path: '/connections/microsoft/onedrive',
    permission: PERMISSION,
    kind: 'act',
    input: {
      body: z.strictObject({
        account: z
          .string()
          .trim()
          .toLowerCase()
          .regex(/^[^@\s/?#]+@[^@\s/?#]+\.[a-z]{2,}$/, {
            error: 'Type the office account’s work mail, like chairman.office@smru.edu.in.',
          }),
      }),
    },
    async work({ tx, user, now, body, access, record }) {
      const office = officeAsAWhole(user.campusId);
      access.requireAt(office);
      const row = await rowFor(tx, user, 'microsoft');
      const drive = await graph<{ id: string; name?: string; driveType?: string }>(
        microsoftToken(row),
        `/users/${encodeURIComponent(body.account)}/drive?$select=id,name,driveType`,
      );
      const rest = { ...row.settings };
      delete rest.siteId;
      delete rest.siteName;
      delete rest.siteUrl;
      const saved = await change(
        tx,
        row,
        {
          settings: {
            ...rest,
            account: body.account,
            driveId: drive.id,
            driveName: `OneDrive of ${body.account}`,
          },
        },
        user.userId,
      );
      await record({
        place: office,
        recordType: 'connection',
        recordId: saved.id,
        change: { kind: 'microsoft', after: { oneDrive: body.account } },
      });
      return { status: 200, body: showConnection(saved, 'microsoft', now) };
    },
  }),

  route({
    method: 'put',
    path: '/connections/microsoft/library',
    permission: PERMISSION,
    kind: 'act',
    input: { body: z.strictObject({ driveId: z.string().min(5).max(200) }) },
    async work({ tx, user, now, body, access, record }) {
      const office = officeAsAWhole(user.campusId);
      access.requireAt(office);
      const row = await rowFor(tx, user, 'microsoft');
      if (row.settings.siteId === undefined) {
        throw new Refusal(409, 'NOT_READY', 'Paste the site’s address first.');
      }
      const libraries = await librariesOf(microsoftToken(row), row.settings.siteId);
      const chosen = libraries.find((each) => each.id === body.driveId);
      if (chosen === undefined) {
        throw new Refusal(400, 'INVALID_INPUT', 'Pick a library of that site from the list.');
      }
      const saved = await change(
        tx,
        row,
        { settings: { ...row.settings, driveId: chosen.id, driveName: chosen.name } },
        user.userId,
      );
      await record({
        place: office,
        recordType: 'connection',
        recordId: saved.id,
        change: { kind: 'microsoft', after: { library: chosen.name } },
      });
      return { status: 200, body: showConnection(saved, 'microsoft', now) };
    },
  }),

  route({
    method: 'put',
    path: '/connections/ai',
    permission: PERMISSION,
    kind: 'act',
    input: {
      body: z.strictObject({
        provider: z.enum(AI_PROVIDERS, { error: 'Pick Claude, OpenAI or Gemini.' }),
        model: z
          .string()
          .trim()
          .regex(/^[A-Za-z0-9._:-]{2,80}$/, { error: 'A model name is like claude-haiku-5-5.' })
          .optional(),
        apiKey: pastedKey('API key').optional(),
      }),
    },
    async work({ tx, user, now, body, access, record }) {
      const office = officeAsAWhole(user.campusId);
      access.requireAt(office);
      const row = await rowFor(tx, user, 'ai');
      // A key belongs to its provider: another provider needs its own key.
      const otherProvider =
        row.settings.provider !== undefined && row.settings.provider !== body.provider;
      if (otherProvider && body.apiKey === undefined) {
        throw new Refusal(
          400,
          'INVALID_INPUT',
          `Paste the ${PROVIDER_NAME[body.provider]} API key too.`,
        );
      }
      const settings = {
        provider: body.provider,
        model: body.model ?? DEFAULT_MODEL[body.provider],
      };
      const saved = await change(
        tx,
        row,
        { settings, ...(body.apiKey === undefined ? {} : sealed(body.apiKey, now)) },
        user.userId,
      );
      await record({
        place: office,
        recordType: 'connection',
        recordId: saved.id,
        change: {
          kind: 'ai',
          after: {
            ...settings,
            key: body.apiKey === undefined ? 'kept' : `pasted, ends ${saved.secret_hint ?? ''}`,
          },
        },
      });
      return { status: 200, body: showConnection(saved, 'ai', now) };
    },
  }),

  // Power Automate (Batch 17): the flow that sends the office's mail. The admin pastes its address.
  route({
    method: 'put',
    path: '/connections/flow',
    permission: PERMISSION,
    kind: 'act',
    input: {
      body: z.strictObject({
        address: z
          .string()
          .trim()
          .max(2000, { error: 'That is longer than any flow address.' })
          .regex(FLOW_ADDRESS, {
            error:
              'Paste the address of the flow’s “When an HTTP request is received” step (https://…logic.azure.com/…).',
          }),
      }),
    },
    async work({ tx, user, now, body, access, record }) {
      const office = officeAsAWhole(user.campusId);
      access.requireAt(office);
      const row = await rowFor(tx, user, 'flow');
      const saved = await change(
        tx,
        row,
        { settings: {}, ...sealed(body.address, now) },
        user.userId,
      );
      await record({
        place: office,
        recordType: 'connection',
        recordId: saved.id,
        change: { kind: 'flow', after: { address: `pasted, ends ${saved.secret_hint ?? ''}` } },
      });
      return { status: 200, body: showConnection(saved, 'flow', now) };
    },
  }),

  route({
    method: 'post',
    path: '/connections/:kind/test',
    permission: PERMISSION,
    kind: 'act',
    input: { params: kindParam },
    async work({ tx, user, now, params, access, record }) {
      const office = officeAsAWhole(user.campusId);
      access.requireAt(office);
      const row = await rowFor(tx, user, params.kind);
      const result: { ok: boolean; message: string; models?: AiModel[] } =
        params.kind === 'microsoft'
          ? await testMicrosoft(row)
          : params.kind === 'flow'
            ? await testFlow(row)
            : await testAi(row);
      const saved = await change(
        tx,
        row,
        {
          checked_at: now,
          check_ok: result.ok,
          check_message: result.message,
          ...(result.ok ? {} : { enabled: false }),
          ...(result.models !== undefined && result.models.length > 0
            ? { settings: { ...row.settings, models: result.models } }
            : {}),
        },
        user.userId,
        false,
      );
      await record({
        place: office,
        recordType: 'connection',
        recordId: saved.id,
        change: {
          kind: params.kind,
          tested: result.ok ? 'passed' : 'failed',
          message: result.message,
        },
      });
      return { status: 200, body: showConnection(saved, params.kind, now) };
    },
  }),

  route({
    method: 'post',
    path: '/connections/:kind/switch',
    permission: PERMISSION,
    kind: 'act',
    input: {
      params: kindParam,
      body: z.strictObject({ on: z.boolean({ error: 'Say on (true) or off (false).' }) }),
    },
    async work({ tx, user, now, params, body, access, record, unchanged }) {
      const office = officeAsAWhole(user.campusId);
      access.requireAt(office);
      const row = await rowFor(tx, user, params.kind);
      if (row.enabled === body.on) {
        unchanged();
        return { status: 200, body: showConnection(row, params.kind, now) };
      }
      if (body.on && row.check_ok !== true) {
        throw new Refusal(
          409,
          'TEST_FIRST',
          'Test the connection first: it can be switched on once the test passes.',
        );
      }
      const saved = await change(tx, row, { enabled: body.on }, user.userId, false);
      await record({
        place: office,
        recordType: 'connection',
        recordId: saved.id,
        change: { kind: params.kind, before: { on: row.enabled }, after: { on: body.on } },
      });
      return { status: 200, body: showConnection(saved, params.kind, now) };
    },
  }),
];
