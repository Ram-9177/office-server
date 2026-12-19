import type { Knex } from 'knex';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { useOutbound } from '../../src/connections/store';
import { connectedVaults } from '../../src/connections/vault';
import { inScope } from '../../src/db/scope';
import { CAMPUS, PERSON } from '../../src/db/seeds/people-and-structure';
import { resetDatabase } from '../../src/db/setup';
import { VaultError } from '../../src/vault';
import { adminOfTestDb, appOfTestDb } from '../db/support';
import { no, office } from '../support/office';
import { clockAt } from '../support/passes';

/** Made-up values: a pretend Microsoft and a pretend Claude answer only these. */
const TENANT = '11111111-2222-4333-8444-555555555555';
const CLIENT = '66666666-7777-4888-9999-000000000000';
const MS_SECRET = 'made-up~microsoft~secret~0123456789-SECX';
const AI_KEY = 'sk-ant-made-up-key-0123456789abcdef-KEYZ';
const calls: string[] = [];

function pretend(url: string, init?: RequestInit): Response {
  const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  calls.push(url);
  if (url === `https://login.microsoftonline.com/${TENANT}/oauth2/v2.0/token`) {
    const body = new URLSearchParams(typeof init?.body === 'string' ? init.body : '');
    return body.get('client_secret') === MS_SECRET && body.get('client_id') === CLIENT
      ? json(200, { access_token: 'made-up-token', expires_in: 3600 })
      : json(401, { error: 'invalid_client' });
  }
  if (
    url.startsWith(
      'https://graph.microsoft.com/v1.0/sites/smru.sharepoint.com:/sites/ChairmanOffice',
    )
  ) {
    return json(200, { id: 'site-1', displayName: 'Chairman Office' });
  }
  if (url.startsWith('https://graph.microsoft.com/v1.0/sites/site-1/drives')) {
    return json(200, {
      value: [
        { id: 'drive-1', name: 'Documents' },
        { id: 'drive-2', name: 'Records' },
      ],
    });
  }
  if (
    url.startsWith('https://graph.microsoft.com/v1.0/users/chairman.office%40made-up.example/drive')
  ) {
    return json(200, { id: 'drive-od', name: 'OneDrive', driveType: 'business' });
  }
  if (url.startsWith('https://graph.microsoft.com/v1.0/drives/drive-1?')) {
    return json(200, { id: 'drive-1', name: 'Documents' });
  }
  if (url.startsWith('https://graph.microsoft.com/v1.0/drives/drive-1/items/')) {
    return json(404, { error: { code: 'itemNotFound' } });
  }
  if (url === 'https://api.anthropic.com/v1/messages') {
    const headers = new Headers(init?.headers);
    const asked = JSON.parse(typeof init?.body === 'string' ? init.body : '{}') as {
      model?: string;
    };
    // Claude's own refusals, as its API words them (16 Dec 2026: every 400 was shown as an unknown model).
    if (asked.model === 'claude-no-such-model') {
      return json(404, {
        type: 'error',
        error: { type: 'not_found_error', message: 'model: claude-no-such-model' },
      });
    }
    if (asked.model === 'claude-refuses') {
      return json(400, {
        type: 'error',
        error: {
          type: 'invalid_request_error',
          message: `Your credit balance is too low. Key ${AI_KEY} was used.`,
        },
      });
    }
    return headers.get('x-api-key') === AI_KEY
      ? json(200, { content: [{ type: 'text', text: 'OK' }] })
      : json(401, { error: { type: 'authentication_error' } });
  }
  return json(404, {});
}

let admin: Knex;
let db: Knex;
beforeAll(async () => {
  admin = adminOfTestDb();
  db = appOfTestDb();
  await resetDatabase(admin);
  useOutbound((input, init) =>
    Promise.resolve(
      pretend(
        typeof input === 'string' ? input : input instanceof URL ? input.href : input.url,
        init,
      ),
    ),
  );
});
afterAll(async () => {
  useOutbound(fetch);
  await Promise.all([admin.destroy(), db.destroy()]);
});

const clock = clockAt();
type Person = Parameters<ReturnType<typeof office>['as']>[0];
const as = (person: Person) => office(db, { clock }).as(person, clock.now());
const farah = () => as(PERSON.msFarah);
const scope = {
  orgId: CAMPUS.aMain.orgId,
  campusId: CAMPUS.aMain.id,
  campusScope: 'SINGLE' as const,
  allowedCampuses: [],
};
const rowsOf = (table: string, where: Record<string, unknown> = {}) =>
  inScope(admin, scope, (tx) => tx.withSchema('office').table(table).where(where).select('*'));

describe('Admin → Connections: only the admin', () => {
  it('refuses office staff and the Chairman, and a person of another organisation', async () => {
    for (const person of [PERSON.babu, PERSON.drIyer, PERSON.ravi]) {
      expect(no(await as(person).get('/connections'))[0]).toBe(403);
      expect(
        no(await as(person).put('/connections/ai', { provider: 'claude', apiKey: AI_KEY }))[0],
      ).toBe(403);
    }
  });

  it('shows two cards, nothing connected, before anything is pasted', async () => {
    const res = await farah().get('/connections');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      microsoft: { enabled: false, key: { set: false, hint: null }, check: null },
      ai: { enabled: false, key: { set: false } },
    });
    expect(
      (res.body as { providers: { key: string }[] }).providers.map((each) => each.key),
    ).toEqual(['claude', 'openai', 'gemini']);
  });
});

describe('Microsoft 365: paste, pick the site and library, test, switch on', () => {
  it('takes the ids and the secret; shows only its last four letters, never the secret', async () => {
    const res = await farah().put('/connections/microsoft', {
      tenantId: TENANT,
      clientId: CLIENT,
      clientSecret: MS_SECRET,
      secretExpiresOn: '2028-12-05',
    });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      enabled: false,
      settings: { tenantId: TENANT, clientId: CLIENT },
      key: { set: true, opens: true, hint: 'SECX', expiresOn: '2028-12-05' },
    });
    expect(JSON.stringify(res.body)).not.toContain(MS_SECRET);
    expect(JSON.stringify((await farah().get('/connections')).body)).not.toContain(MS_SECRET);
  });

  it('keeps the secret sealed in the table, and out of the history', async () => {
    const [row] = (await rowsOf('connections', { kind: 'microsoft' })) as unknown[];
    expect(JSON.stringify(row)).not.toContain(MS_SECRET);
    expect(String((row as { secret_sealed: string }).secret_sealed)).toMatch(/^v1\./);
    const history = await rowsOf('history', { record_type: 'connection' });
    expect(history.length).toBeGreaterThan(0);
    expect(JSON.stringify(history)).not.toContain(MS_SECRET);
    expect(JSON.stringify(history)).toContain('pasted, ends SECX');
  });

  it('cannot be switched on before a test passes', async () => {
    expect(no(await farah().post('/connections/microsoft/switch', { on: true }))).toEqual([
      409,
      'TEST_FIRST',
      'Test the connection first: it can be switched on once the test passes.',
    ]);
  });

  it('finds the site from its address and lists its libraries; refuses another address', async () => {
    expect(
      no(
        await farah().post('/connections/microsoft/site', { siteUrl: 'https://example.com/x' }),
      )[0],
    ).toBe(400);
    const res = await farah().post('/connections/microsoft/site', {
      siteUrl: 'https://smru.sharepoint.com/sites/ChairmanOffice/Shared%20Documents',
    });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      connection: {
        settings: {
          siteId: 'site-1',
          siteName: 'Chairman Office',
          siteUrl: 'https://smru.sharepoint.com/sites/ChairmanOffice',
        },
      },
      libraries: [
        { id: 'drive-1', name: 'Documents' },
        { id: 'drive-2', name: 'Records' },
      ],
    });
  });

  it('can keep the files in the office account’s own OneDrive instead', async () => {
    expect(
      no(await farah().put('/connections/microsoft/onedrive', { account: 'not a mail' }))[0],
    ).toBe(400);
    const res = await farah().put('/connections/microsoft/onedrive', {
      account: 'Chairman.Office@made-up.example',
    });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      enabled: false,
      settings: {
        account: 'chairman.office@made-up.example',
        driveId: 'drive-od',
        driveName: 'OneDrive of chairman.office@made-up.example',
      },
    });
    // Back to the site, for the rest of these tests.
    await farah().post('/connections/microsoft/site', {
      siteUrl: 'https://smru.sharepoint.com/sites/ChairmanOffice',
    });
  });

  it('takes only a library of that site', async () => {
    expect(
      no(await farah().put('/connections/microsoft/library', { driveId: 'drive-99' }))[0],
    ).toBe(400);
    const res = await farah().put('/connections/microsoft/library', { driveId: 'drive-1' });
    expect(res.body).toMatchObject({ settings: { driveId: 'drive-1', driveName: 'Documents' } });
  });

  it('tests, then switches on and off; each is in the history', async () => {
    const tested = await farah().post('/connections/microsoft/test');
    expect(tested.body).toMatchObject({
      check: { ok: true, message: 'Connected to the library "Documents".' },
    });
    expect((await farah().post('/connections/microsoft/switch', { on: true })).body).toMatchObject({
      enabled: true,
    });
    const changes = (await rowsOf('history', { record_type: 'connection' })).map((each) =>
      JSON.stringify((each as { change: unknown }).change),
    );
    expect(changes.some((each) => each.includes('"tested":"passed"'))).toBe(true);
    expect(changes.some((each) => each.includes('"after":{"on":true}'))).toBe(true);
  });

  it('the vault then reaches Microsoft for this office', async () => {
    const vault = connectedVaults(db).of({ orgId: CAMPUS.aMain.orgId, campusId: CAMPUS.aMain.id });
    // The pretend Microsoft has no such file: "not found" proves the call reached it.
    await vault.stat('no-such-item').catch(() => undefined);
    expect(
      calls.some((each) =>
        each.startsWith('https://graph.microsoft.com/v1.0/drives/drive-1/items/'),
      ),
    ).toBe(true);
  });

  it('a change to the ids keeps the secret, switches it off, and asks for a new test', async () => {
    const res = await farah().put('/connections/microsoft', { tenantId: TENANT });
    expect(res.body).toMatchObject({
      enabled: false,
      key: { set: true, hint: 'SECX' },
      check: null,
    });
  });

  it('a wrong secret fails its test with a sentence, and stays off', async () => {
    await farah().put('/connections/microsoft', { clientSecret: 'a-wrong-secret-0123456789' });
    const res = await farah().post('/connections/microsoft/test');
    expect(res.body).toMatchObject({
      enabled: false,
      check: {
        ok: false,
        message:
          'Microsoft refused the tenant id, the client id or the secret. Check them, and paste the secret again.',
      },
    });
  });
});

describe('the vault while Microsoft is not switched on', () => {
  it('says it is away, in words a person understands', async () => {
    const vault = connectedVaults(db).of({ orgId: CAMPUS.aMain.orgId, campusId: CAMPUS.aMain.id });
    const failed = await vault.stat('x').catch((err: unknown) => err);
    expect(failed).toBeInstanceOf(VaultError);
    expect(failed).toMatchObject({
      code: 'AWAY',
      message: 'Microsoft 365 is not connected yet. An admin connects it in Admin → Connections.',
    });
  });
});

describe('AI inside the app: Claude like the console — paste, test, on and off', () => {
  it('needs a key for a new provider; tests it; refuses a wrong key with a sentence', async () => {
    await farah().put('/connections/ai', {
      provider: 'claude',
      apiKey: 'sk-ant-a-wrong-key-0123456789',
    });
    expect((await farah().post('/connections/ai/test')).body).toMatchObject({
      check: { ok: false, message: 'Claude refused the key. Paste it again.' },
    });
    const right = await farah().put('/connections/ai', { provider: 'claude', apiKey: AI_KEY });
    expect(right.body).toMatchObject({
      settings: { provider: 'claude', model: 'claude-haiku-5-5' },
      key: { hint: 'KEYZ' },
    });
    expect(JSON.stringify(right.body)).not.toContain(AI_KEY);
    expect((await farah().post('/connections/ai/test')).body).toMatchObject({
      check: { ok: true, message: 'Connected to Claude (claude-haiku-5-5).' },
    });
    expect((await farah().post('/connections/ai/switch', { on: true })).body).toMatchObject({
      enabled: true,
    });
  });

  it('says what Claude said: an unknown model, or Claude’s own reason, never the key', async () => {
    await farah().put('/connections/ai', { provider: 'claude', model: 'claude-no-such-model' });
    expect((await farah().post('/connections/ai/test')).body).toMatchObject({
      check: { ok: false, message: 'Claude does not know the model "claude-no-such-model".' },
    });
    await farah().put('/connections/ai', { provider: 'claude', model: 'claude-refuses' });
    const refused = (await farah().post('/connections/ai/test')).body as {
      check: { ok: boolean; message: string };
    };
    expect(refused.check.ok).toBe(false);
    expect(refused.check.message).toContain('Claude refused the test');
    expect(refused.check.message).toContain('Your credit balance is too low.');
    expect(refused.check.message).not.toContain('does not know the model');
    expect(JSON.stringify(refused)).not.toContain(AI_KEY);
    await farah().put('/connections/ai', { provider: 'claude', model: 'claude-haiku-5-5' });
  });

  it('a change of provider without its own key is refused', async () => {
    expect(no(await farah().put('/connections/ai', { provider: 'openai' }))).toEqual([
      400,
      'INVALID_INPUT',
      'Paste the OpenAI API key too.',
    ]);
  });

  it('switching off is one call, and is in the history', async () => {
    expect((await farah().post('/connections/ai/switch', { on: false })).body).toMatchObject({
      enabled: false,
    });
    const history = await rowsOf('history', { record_type: 'connection' });
    expect(JSON.stringify(history)).not.toContain(AI_KEY);
  });
});
