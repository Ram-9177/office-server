import type { Knex } from 'knex';
import { createMicrosoftTokenProvider } from '../auth/external';
import { connectionOf, openSealed, outboundFetch, secretOf } from '../connections/store';
import { MICROSOFT_SIGN_IN } from '../connections/vault';
import { Secret } from '../secret';

/**
 * The Microsoft accounts mail is read from (Batch 18): the primary one (the office's `microsoft`
 * connection, which also holds the files) and the ones the admin adds beside it, all under the one
 * umbrella of this office.
 */
export interface MailAccountRow {
  id: string;
  org_id: string;
  campus_id: string;
  name: string;
  tenant_id: string;
  client_id: string;
  secret_sealed: string | null;
  secret_hint: string | null;
  secret_set_at: Date | null;
  enabled: boolean;
  checked_at: Date | null;
  check_ok: boolean | null;
  check_message: string | null;
}

export const mailAccounts = (tx: Knex.Transaction) =>
  tx.withSchema('office').table('mail_accounts');

/** What a screen may see of an account: never its key, only its last four letters. */
export function showMailAccount(row: MailAccountRow) {
  return {
    id: row.id,
    name: row.name,
    tenantId: row.tenant_id,
    clientId: row.client_id,
    key: { set: row.secret_sealed !== null, hint: row.secret_hint },
    enabled: row.enabled,
    check:
      row.checked_at === null
        ? null
        : {
            at: row.checked_at.toISOString(),
            ok: row.check_ok === true,
            message: row.check_message,
          },
  };
}

/** Kept between beats, so Microsoft is asked for a new token only when the old one runs out. */
const tokens = new Map<string, () => Promise<string>>();

function tokenOf(key: string, tenantId: string, clientId: string, secret: string) {
  let token = tokens.get(key);
  if (token === undefined) {
    token = createMicrosoftTokenProvider(
      { tenantId, clientId, clientSecret: new Secret(secret), authBaseUrl: MICROSOFT_SIGN_IN },
      outboundFetch,
    );
    tokens.set(key, token);
  }
  return token;
}

export class NotConnected extends Error {}

/** The sign-in for a mailbox's account: the primary one, or the added one it names. */
export async function tokenForAccount(
  tx: Knex.Transaction,
  campusId: string,
  accountId: string | null,
): Promise<() => Promise<string>> {
  if (accountId === null) {
    const primary = await connectionOf(tx, campusId, 'microsoft');
    const secret = secretOf(primary);
    const { tenantId, clientId } = primary?.settings ?? {};
    if (primary?.enabled !== true || secret === undefined || !tenantId || !clientId) {
      throw new NotConnected(
        'Microsoft is not connected yet: the admin connects it in Connections.',
      );
    }
    return tokenOf(
      `${campusId}/primary/${primary.secret_set_at?.toISOString() ?? ''}`,
      tenantId,
      clientId,
      secret,
    );
  }
  const account = await mailAccounts(tx)
    .where({ id: accountId, campus_id: campusId })
    .first<MailAccountRow | undefined>();
  const secret = openSealed(account?.secret_sealed ?? null);
  if (account === undefined || !account.enabled || secret === undefined) {
    throw new NotConnected(
      'This mailbox’s Microsoft account is switched off or has no key: the admin looks at it in Connections.',
    );
  }
  return tokenOf(
    `${campusId}/${account.id}/${account.secret_set_at?.toISOString() ?? ''}`,
    account.tenant_id,
    account.client_id,
    secret,
  );
}

/** One fresh sign-in with an account's keys, kept nowhere: the admin's test. */
export async function signInOnce(row: MailAccountRow): Promise<void> {
  const secret = openSealed(row.secret_sealed);
  if (secret === undefined) throw new NotConnected('No key is pasted for this account.');
  await createMicrosoftTokenProvider(
    {
      tenantId: row.tenant_id,
      clientId: row.client_id,
      clientSecret: new Secret(secret),
      authBaseUrl: MICROSOFT_SIGN_IN,
    },
    outboundFetch,
  )();
}

/** For the tests: forget every kept token. */
export function forgetMailTokens(): void {
  tokens.clear();
}
