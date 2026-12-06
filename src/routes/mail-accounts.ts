import { z } from 'zod';
import { connectionOf, sealed } from '../connections/store';
import { Refusal } from '../http/errors';
import { route, type RouteDefinition } from '../http/route';
import { input } from '../http/input';
import {
  forgetMailTokens,
  mailAccounts,
  showMailAccount,
  signInOnce,
  type MailAccountRow,
} from '../mail/accounts';
import { officeAsAWhole, tidy } from '../services/businesses';

/**
 * More Microsoft accounts under the office's umbrella (Batch 18). The primary account is the office's
 * `microsoft` connection; a Business with a Microsoft 365 of its own is added here, by the admin only,
 * for reading its mail. Keys are pasted, sealed, and never shown again but for their last four letters.
 */
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const noSuchAccount = () => new Refusal(404, 'NOT_FOUND', 'There is no such Microsoft account.');

export const MAIL_ACCOUNT_ROUTES: RouteDefinition[] = [
  // The names of the accounts a person may connect a mailbox in: no ids of tenants, no keys.
  route({
    method: 'get',
    path: '/mail-accounts/choices',
    permission: 'office.mail.connect',
    kind: 'read',
    async work({ tx, user, access }) {
      access.reachIn(user.campusId);
      const rows = await mailAccounts(tx)
        .where({ campus_id: user.campusId, enabled: true })
        .orderBy('name')
        .select<{ id: string; name: string }[]>('id', 'name');
      const primary = await connectionOf(tx, user.campusId, 'microsoft');
      return { status: 200, body: { primary: primary?.enabled === true, rows } };
    },
  }),

  route({
    method: 'get',
    path: '/mail-accounts',
    permission: 'office.connection.manage',
    kind: 'read',
    async work({ tx, user, access }) {
      access.requireAt(officeAsAWhole(user.campusId));
      const primary = await connectionOf(tx, user.campusId, 'microsoft');
      const rows = await mailAccounts(tx)
        .where('campus_id', user.campusId)
        .orderBy('name')
        .select<MailAccountRow[]>('*');
      return {
        status: 200,
        body: {
          primary: {
            connected: primary?.enabled === true,
            tenantId: primary?.settings.tenantId ?? null,
          },
          rows: rows.map(showMailAccount),
        },
      };
    },
  }),

  route({
    method: 'post',
    path: '/mail-accounts',
    permission: 'office.connection.manage',
    kind: 'act',
    input: {
      body: z.strictObject({
        name: z
          .string({ error: 'Name this account, as the office calls it.' })
          .transform(tidy)
          .pipe(
            z
              .string()
              .min(2, { error: 'Name it in a few letters.' })
              .max(80, { error: 'Keep the name under 80 letters.' }),
          ),
        tenantId: z
          .string()
          .trim()
          .regex(GUID, { error: 'The tenant id looks like 8-4-4-4-12 letters and digits.' }),
        clientId: z
          .string()
          .trim()
          .regex(GUID, { error: 'The client id looks like 8-4-4-4-12 letters and digits.' }),
        secret: z.string().trim().min(10, { error: 'Paste the whole client secret.' }).max(500),
      }),
    },
    async work({ tx, user, now, body, access, record }) {
      const place = officeAsAWhole(user.campusId);
      access.requireAt(place);
      const primary = await connectionOf(tx, user.campusId, 'microsoft');
      if (primary?.settings.tenantId?.toLowerCase() === body.tenantId.toLowerCase()) {
        throw new Refusal(
          409,
          'IS_THE_PRIMARY',
          'This is the office’s primary Microsoft account: its mailboxes are read through it already.',
        );
      }
      const twin = await mailAccounts(tx)
        .where({ campus_id: user.campusId })
        .where(
          (q) =>
            void q
              .whereRaw('lower(tenant_id) = lower(?)', [body.tenantId])
              .orWhereRaw('lower(name) = lower(?)', [body.name]),
        )
        .first<MailAccountRow | undefined>();
      if (twin !== undefined) {
        throw new Refusal(
          409,
          'ALREADY_ADDED',
          `This account is added already, as “${twin.name}”.`,
        );
      }
      const [made] = await mailAccounts(tx)
        .insert({
          org_id: user.orgId,
          campus_id: user.campusId,
          name: body.name,
          tenant_id: body.tenantId,
          client_id: body.clientId,
          ...sealed(body.secret, now),
          updated_by: user.userId,
        })
        .returning<MailAccountRow[]>('*');
      if (made === undefined) throw new Error('The account was not saved.');
      await record({
        place,
        recordType: 'mail_account',
        recordId: made.id,
        change: { added: { name: made.name, tenantId: made.tenant_id } },
      });
      return { status: 201, body: showMailAccount(made) };
    },
  }),

  route({
    method: 'post',
    path: '/mail-accounts/:id/test',
    permission: 'office.connection.manage',
    kind: 'act',
    input: { params: z.object({ id: input.id() }) },
    async work({ tx, user, now, params, access, record }) {
      const place = officeAsAWhole(user.campusId);
      access.requireAt(place);
      const row = await mailAccounts(tx)
        .where({ id: params.id, campus_id: user.campusId })
        .forUpdate()
        .first<MailAccountRow | undefined>();
      if (row === undefined) throw noSuchAccount();
      let ok = true;
      let message = 'Microsoft accepted the keys.';
      try {
        // The sign-in itself is the test: Microsoft gives a token only for a right tenant, client and secret.
        await signInOnce(row);
      } catch {
        ok = false;
        message =
          'Microsoft refused the tenant id, the client id or the secret. Check them, and paste the secret again.';
      }
      const [saved] = await mailAccounts(tx)
        .where('id', row.id)
        .update({
          enabled: row.enabled && ok,
          checked_at: now,
          check_ok: ok,
          check_message: message,
          updated_at: tx.fn.now(),
        })
        .returning<MailAccountRow[]>('*');
      if (saved === undefined) throw noSuchAccount();
      await record({
        place,
        recordType: 'mail_account',
        recordId: row.id,
        change: { tested: { ok } },
      });
      return { status: 200, body: showMailAccount(saved) };
    },
  }),

  route({
    method: 'post',
    path: '/mail-accounts/:id/switch',
    permission: 'office.connection.manage',
    kind: 'act',
    input: {
      params: z.object({ id: input.id() }),
      body: z.strictObject({ on: z.boolean() }),
    },
    async work({ tx, user, params, body, access, record, unchanged }) {
      const place = officeAsAWhole(user.campusId);
      access.requireAt(place);
      const row = await mailAccounts(tx)
        .where({ id: params.id, campus_id: user.campusId })
        .forUpdate()
        .first<MailAccountRow | undefined>();
      if (row === undefined) throw noSuchAccount();
      if (row.enabled === body.on) {
        unchanged();
        return { status: 200, body: showMailAccount(row) };
      }
      if (body.on && row.check_ok !== true) {
        throw new Refusal(
          409,
          'NOT_TESTED',
          'Test the account first; it is switched on once Microsoft accepts it.',
        );
      }
      const [saved] = await mailAccounts(tx)
        .where('id', row.id)
        .update({ enabled: body.on, updated_by: user.userId, updated_at: tx.fn.now() })
        .returning<MailAccountRow[]>('*');
      if (saved === undefined) throw noSuchAccount();
      forgetMailTokens();
      await record({
        place,
        recordType: 'mail_account',
        recordId: row.id,
        change: { switched: { on: body.on } },
      });
      return { status: 200, body: showMailAccount(saved) };
    },
  }),
];
