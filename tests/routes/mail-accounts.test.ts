import type { Knex } from 'knex';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connections, sealed, useOutbound } from '../../src/connections/store';
import { inScope } from '../../src/db/scope';
import { BUSINESS } from '../../src/db/seeds/businesses';
import { CAMPUS, PERSON } from '../../src/db/seeds/people-and-structure';
import { resetDatabase } from '../../src/db/setup';
import { forgetMailTokens } from '../../src/mail/accounts';
import { syncMailboxes } from '../../src/mail/sync';
import { adminOfTestDb, appOfTestDb } from '../db/support';
import { no, office } from '../support/office';
import { clockAt } from '../support/passes';

/**
 * Mail under one umbrella (Batch 18): the primary Microsoft account and others the admin adds, real
 * mail read from Microsoft each beat (Inbox and Sent Items only), a Business's mail for its people,
 * and Gmail answered with forwarding.
 */
let admin: Knex;
let db: Knex;
type Person = Parameters<ReturnType<typeof office>['as']>[0];
const clock = clockAt();
const as = (person: Person) => office(db, { clock }).as(person, clock.now());
const later = () => clock.set(new Date(clock.now().getTime() + 60_000));
const SCOPE = {
  orgId: CAMPUS.aMain.orgId,
  campusId: CAMPUS.aMain.id,
  campusScope: 'SINGLE' as const,
  allowedCampuses: [],
};

const PRIMARY = '11111111-2222-4333-8444-555555555555';
const OTHER = '99999999-8888-4777-8666-555555555555';
const CLIENT = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const GRAPH = 'https://graph.microsoft.com/v1.0';
const asked: string[] = [];
let otherSecretWorks = true;

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const inboxPage1 = `${GRAPH}/users/babu%40made-up.example/mailFolders/inbox/messages/delta`;

beforeAll(async () => {
  admin = adminOfTestDb();
  db = appOfTestDb();
  await resetDatabase(admin);
  forgetMailTokens();
  useOutbound((input) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    asked.push(url);
    if (url === `https://login.microsoftonline.com/${PRIMARY}/oauth2/v2.0/token`) {
      return Promise.resolve(json(200, { access_token: 'made-up-primary', expires_in: 3600 }));
    }
    if (url === `https://login.microsoftonline.com/${OTHER}/oauth2/v2.0/token`) {
      return Promise.resolve(
        otherSecretWorks
          ? json(200, { access_token: 'made-up-other', expires_in: 3600 })
          : json(401, { error: 'invalid_client' }),
      );
    }
    if (url.startsWith(inboxPage1)) {
      return Promise.resolve(
        json(200, {
          value: [
            {
              id: 'm1',
              internetMessageId: '<lease-1@made-up.example>',
              subject: 'Hostel lease renewal',
              from: { emailAddress: { address: 'landlord@made-up.example' } },
              toRecipients: [{ emailAddress: { address: 'babu@made-up.example' } }],
              receivedDateTime: '2026-12-01T05:00:00Z',
              body: {
                content: 'Dear Sir, the rent for the hostel land is 2,40,000 a month from January.',
              },
              hasAttachments: true,
            },
          ],
          '@odata.nextLink': `${GRAPH}/made-up-next-page`,
        }),
      );
    }
    if (url === `${GRAPH}/made-up-next-page`) {
      return Promise.resolve(
        json(200, {
          value: [
            { id: 'gone', '@removed': { reason: 'deleted' } },
            {
              id: 'm2',
              internetMessageId: '<lease-2@made-up.example>',
              subject: 'Hostel lease: signed copy',
              from: { emailAddress: { address: 'landlord@made-up.example' } },
              receivedDateTime: '2026-12-02T05:00:00Z',
              body: { content: 'Signed copy to follow.' },
              hasAttachments: false,
            },
          ],
          '@odata.deltaLink': `${GRAPH}/made-up-inbox-delta`,
        }),
      );
    }
    if (url.includes('/mailFolders/sentitems/messages/delta')) {
      return Promise.resolve(
        json(200, { value: [], '@odata.deltaLink': `${GRAPH}/made-up-sent-delta` }),
      );
    }
    if (url === `${GRAPH}/made-up-inbox-delta` || url === `${GRAPH}/made-up-sent-delta`) {
      return Promise.resolve(json(200, { value: [], '@odata.deltaLink': url }));
    }
    if (url.endsWith('/messages/m1/attachments')) {
      return Promise.resolve(
        json(200, {
          value: [
            {
              '@odata.type': '#microsoft.graph.fileAttachment',
              name: 'Lease.pdf',
              size: 11,
              contentBytes: Buffer.from('%PDF-made-up').toString('base64'),
            },
          ],
        }),
      );
    }
    return Promise.resolve(json(404, {}));
  });
  // The office's primary Microsoft account, as the admin left it in Connections.
  await inScope(admin, SCOPE, (tx) =>
    connections(tx).insert({
      org_id: SCOPE.orgId,
      campus_id: SCOPE.campusId,
      kind: 'microsoft',
      enabled: true,
      settings: { tenantId: PRIMARY, clientId: CLIENT },
      ...sealed('made-up-primary-secret-0001', clock.now()),
    }),
  );
});

afterAll(async () => {
  await Promise.all([admin.destroy(), db.destroy()]);
});

const sync = () => inScope(db, SCOPE, (tx) => syncMailboxes(tx, SCOPE.campusId, clock.now()));

describe('more Microsoft accounts under the umbrella', () => {
  it('only the admin adds one; the key is never shown again; the primary one cannot be added twice', async () => {
    const add = {
      name: 'Family Holdings Microsoft',
      tenantId: OTHER,
      clientId: CLIENT,
      secret: 'made-up-other-secret-77',
    };
    expect(no(await as(PERSON.babu).post('/mail-accounts', add))[0]).toBe(403);
    expect(
      no(await as(PERSON.msFarah).post('/mail-accounts', { ...add, tenantId: 'not-an-id' }))[0],
    ).toBe(400);
    expect(
      no(await as(PERSON.msFarah).post('/mail-accounts', { ...add, tenantId: PRIMARY })).slice(
        0,
        2,
      ),
    ).toEqual([409, 'IS_THE_PRIMARY']);
    const made = await as(PERSON.msFarah).post('/mail-accounts', add);
    expect(made.status).toBe(201);
    expect(JSON.stringify(made.body)).not.toContain('made-up-other-secret');
    expect(made.body).toMatchObject({
      key: { set: true, hint: expect.any(String) as unknown },
      enabled: false,
    });
    expect(no(await as(PERSON.msFarah).post('/mail-accounts', add)).slice(0, 2)).toEqual([
      409,
      'ALREADY_ADDED',
    ]);
  });

  it('is switched on only after Microsoft accepts its keys', async () => {
    later();
    // Off and untested, it is not offered to whoever connects a mailbox.
    expect((await as(PERSON.babu).get('/mail-accounts/choices')).body).toEqual({
      primary: true,
      rows: [],
    });
    const list = (await as(PERSON.msFarah).get('/mail-accounts')).body as {
      primary: { connected: boolean };
      rows: { id: string }[];
    };
    expect(list.primary.connected).toBe(true);
    const id = list.rows[0]?.id ?? '';
    expect(
      no(await as(PERSON.msFarah).post(`/mail-accounts/${id}/switch`, { on: true })).slice(0, 2),
    ).toEqual([409, 'NOT_TESTED']);
    otherSecretWorks = false;
    later();
    expect((await as(PERSON.msFarah).post(`/mail-accounts/${id}/test`)).body).toMatchObject({
      check: { ok: false },
    });
    otherSecretWorks = true;
    later();
    expect((await as(PERSON.msFarah).post(`/mail-accounts/${id}/test`)).body).toMatchObject({
      check: { ok: true },
    });
    later();
    expect(
      (await as(PERSON.msFarah).post(`/mail-accounts/${id}/switch`, { on: true })).body,
    ).toMatchObject({
      enabled: true,
    });
    // Now it is offered: its name only, never its tenant, client or key.
    const choices = (await as(PERSON.babu).get('/mail-accounts/choices')).body as {
      rows: Record<string, unknown>[];
    };
    expect(choices.rows).toEqual([{ id, name: expect.any(String) as string }]);
  });
});

describe('connecting a mailbox', () => {
  it('a personal Gmail is answered with forwarding, in plain words', async () => {
    const res = await as(PERSON.babu).post('/mailboxes', {
      address: 'babu.personal@gmail.com',
      provider: 'gmail',
      startDate: '2026-11-01',
    });
    expect(no(res).slice(0, 2)).toEqual([400, 'FORWARD_GMAIL']);
    expect(no(res)[2]).toMatch(/forward/i);
  });

  it('a Business can be named only by someone who works in it', async () => {
    const res = await as(PERSON.babu).post('/mailboxes', {
      address: 'fh@made-up.example',
      provider: 'microsoft',
      startDate: '2026-11-01',
      businessId: BUSINESS.family.id,
    });
    expect(no(res).slice(0, 2)).toEqual([400, 'NO_SUCH_BUSINESS']);
  });
});

describe('reading mail from Microsoft, each beat', () => {
  it('reads only Inbox and Sent Items, page by page, with full bodies and attachments', async () => {
    later();
    expect(
      (
        await as(PERSON.babu).post('/mailboxes', {
          address: 'babu@made-up.example',
          provider: 'microsoft',
          startDate: '2026-11-01',
        })
      ).status,
    ).toBe(201);
    asked.length = 0;
    const done = await sync();
    expect(done).toMatchObject({ mailboxes: 1, imported: 2, failed: 0 });
    const read = asked.filter((u) => u.startsWith(GRAPH));
    expect(read.every((u) => !/personal/i.test(u))).toBe(true);
    expect(read.some((u) => u.includes('/mailFolders/inbox/'))).toBe(true);
    expect(read.some((u) => u.includes('/mailFolders/sentitems/'))).toBe(true);

    later();
    const mail = (await as(PERSON.anand).get('/mail?q=hostel')).body as {
      rows: {
        subject: string;
        bodyText: string;
        folder: string;
        attachments: { name: string }[];
      }[];
    };
    const lease = mail.rows.find((m) => m.subject === 'Hostel lease renewal');
    expect(lease).toMatchObject({ folder: 'inbox', attachments: [{ name: 'Lease.pdf' }] });
    expect(lease?.bodyText).toContain('2,40,000 a month from January');
  });

  it('next time, each folder goes on from where it was left', async () => {
    later();
    asked.length = 0;
    expect((await sync()).imported).toBe(0);
    const read = asked.filter((u) => u.startsWith(GRAPH));
    expect(read).toEqual(
      expect.arrayContaining([`${GRAPH}/made-up-inbox-delta`, `${GRAPH}/made-up-sent-delta`]),
    );
    expect(read.some((u) => u.startsWith(inboxPage1))).toBe(false);
  });

  it('a mailbox that fails says why on its card, and the others go on', async () => {
    later();
    // Kiran's mailbox lives in the added account, which the admin then switches off.
    const list = (await as(PERSON.msFarah).get('/mail-accounts')).body as {
      rows: { id: string }[];
    };
    const accountId = list.rows[0]?.id ?? '';
    expect(
      (
        await as(PERSON.kiran).post('/mailboxes', {
          address: 'kiran@familyholdings.example',
          provider: 'microsoft',
          startDate: '2026-11-01',
          accountId,
          businessId: BUSINESS.family.id,
        })
      ).status,
    ).toBe(201);
    later();
    await as(PERSON.msFarah).post(`/mail-accounts/${accountId}/switch`, { on: false });
    later();
    const done = await sync();
    expect(done).toMatchObject({ mailboxes: 2, failed: 1 });
    // Kiran sees only his own mailbox; the records owner sees the office's.
    const own = (await as(PERSON.kiran).get('/mailboxes')).body as { rows: { address: string }[] };
    expect(own.rows.map((b) => b.address)).toEqual(['kiran@familyholdings.example']);
    const boxes = (await as(PERSON.anand).get('/mailboxes')).body as {
      rows: { address: string; lastError: string | null }[];
    };
    expect(boxes.rows.find((b) => b.address === 'kiran@familyholdings.example')?.lastError).toMatch(
      /switched off/,
    );
    expect(boxes.rows.find((b) => b.address === 'babu@made-up.example')?.lastError).toBeNull();
  });
});

describe('a Business’s mail is for its people', () => {
  it('mail from the Family Holdings mailbox reaches its people and the Chairman, never the rest', async () => {
    later();
    const list = (await as(PERSON.msFarah).get('/mail-accounts')).body as {
      rows: { id: string }[];
    };
    await as(PERSON.msFarah).post(`/mail-accounts/${list.rows[0]?.id ?? ''}/switch`, { on: true });
    const box = (
      (await as(PERSON.kiran).get('/mailboxes')).body as {
        rows: { id: string; address: string }[];
      }
    ).rows.find((b) => b.address === 'kiran@familyholdings.example');
    later();
    expect(
      (
        await as(PERSON.kiran).post(`/mailboxes/${box?.id ?? ''}/sync`, {
          messages: [
            {
              internetMessageId: '<fh-1@made-up.example>',
              subject: 'Family Holdings board minutes',
              sender: 'secretary@familyholdings.example',
              recipients: 'kiran@familyholdings.example',
              folder: 'inbox',
              sentAt: '2026-12-03T05:00:00.000Z',
              bodyText: 'Minutes of the board.',
              attachments: [],
            },
          ],
        })
      ).status,
    ).toBe(200);
    later();
    const seen = async (person: Person) =>
      ((await as(person).get('/mail?q=minutes')).body as { rows: { subject: string }[] }).rows.map(
        (m) => m.subject,
      );
    expect(await seen(PERSON.kiran)).toContain('Family Holdings board minutes');
    expect(await seen(PERSON.drIyer)).toContain('Family Holdings board minutes');
    expect(await seen(PERSON.anand)).toContain('Family Holdings board minutes');
    expect(await seen(PERSON.suresh)).not.toContain('Family Holdings board minutes');
    // And a person whose role is in Family Holdings only never reads the office's own mail.
    const kiranAll = (
      (await as(PERSON.kiran).get('/mail?q=hostel')).body as { rows: { subject: string }[] }
    ).rows;
    expect(kiranAll.map((m) => m.subject)).not.toContain('Hostel lease renewal');
    const searched = (await as(PERSON.suresh).get('/search?q=minutes')).body as {
      mails: { rows: unknown[] };
    };
    expect(JSON.stringify(searched)).not.toContain('Family Holdings board minutes');
  });
});
