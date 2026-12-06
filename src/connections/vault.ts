import type { Knex } from 'knex';
import { Secret } from '../secret';
import { VaultError, type Site, type Vault, type Vaults } from '../vault';
import { microsoftGraphVaults } from '../vault/graph';
import { keptConnectionOf, outboundFetch, secretOf } from './store';

export const GRAPH = 'https://graph.microsoft.com/v1.0';
export const MICROSOFT_SIGN_IN = 'https://login.microsoftonline.com';

const NOT_CONNECTED =
  'Microsoft 365 is not connected yet. An admin connects it in Admin → Connections.';
const NOT_OPENED =
  'The Microsoft 365 key cannot be opened on this server. An admin pastes it again in Admin → Connections.';

/**
 * The vault of an office whose Microsoft 365 an admin connected in the app (Batch 16). Each call finds
 * the office's connection (kept for a minute), and goes to Microsoft only while it is switched on.
 * Off, half set, or a key this server cannot open: the call answers that the vault is away.
 */
export function connectedVaults(db: Knex, urls: { graph?: string; signIn?: string } = {}): Vaults {
  const made = new Map<string, { sealed: string; vault: Vault }>();

  async function current(site: Site): Promise<Vault> {
    const row = await keptConnectionOf(db, site, 'microsoft');
    const plain = row?.settings ?? {};
    if (
      row?.enabled !== true ||
      row.secret_sealed === null ||
      plain.tenantId === undefined ||
      plain.clientId === undefined ||
      plain.driveId === undefined
    ) {
      throw new VaultError('AWAY', NOT_CONNECTED);
    }
    const secret = secretOf(row);
    if (secret === undefined) throw new VaultError('AWAY', NOT_OPENED);
    // One Microsoft vault per office and per pasted key, so its token is kept between calls.
    const name = `${site.campusId}/${row.updated_at.toISOString()}`;
    const ready = made.get(site.campusId);
    if (ready !== undefined && ready.sealed === name) return ready.vault;
    const vault = microsoftGraphVaults(
      {
        tenantId: plain.tenantId,
        clientId: plain.clientId,
        clientSecret: new Secret(secret),
        driveId: plain.driveId,
        ...(plain.siteId === undefined ? {} : { siteId: plain.siteId }),
        graphBaseUrl: urls.graph ?? GRAPH,
        authBaseUrl: urls.signIn ?? MICROSOFT_SIGN_IN,
      },
      outboundFetch,
    ).of(site);
    made.set(site.campusId, { sealed: name, vault });
    return vault;
  }

  return {
    of(site: Site): Vault {
      return {
        put: async (...a: Parameters<Vault['put']>) => (await current(site)).put(...a),
        save: async (...a: Parameters<Vault['save']>) => (await current(site)).save(...a),
        read: async (...a: Parameters<Vault['read']>) => (await current(site)).read(...a),
        stat: async (...a: Parameters<Vault['stat']>) => (await current(site)).stat(...a),
        find: async (...a: Parameters<Vault['find']>) => (await current(site)).find(...a),
        versions: async (...a: Parameters<Vault['versions']>) =>
          (await current(site)).versions(...a),
        copy: async (...a: Parameters<Vault['copy']>) => (await current(site)).copy(...a),
        rename: async (...a: Parameters<Vault['rename']>) => (await current(site)).rename(...a),
        remove: async (...a: Parameters<Vault['remove']>) => (await current(site)).remove(...a),
        changes: async (...a: Parameters<Vault['changes']>) => (await current(site)).changes(...a),
        editLink: async (...a: Parameters<Vault['editLink']>) =>
          (await current(site)).editLink(...a),
      };
    },
  };
}
