import type { Knex } from 'knex';
import { SCHEMA } from '../db/knex';
import { inScope } from '../db/scope';
import type { FetchLike } from '../auth/external';
import { dayOnly } from '../services/documents';
import { hintOf, seal, unseal } from './seal';

/**
 * The office's connections to Microsoft 365 and to an AI, as an admin set them in Admin → Connections
 * (Batch 16). One row per office and kind. A pasted key is kept only sealed; the rest is plain.
 */
export type ConnectionKind = 'microsoft' | 'ai' | 'flow';
export const AI_PROVIDERS = ['claude', 'openai', 'gemini'] as const;
export type AiProvider = (typeof AI_PROVIDERS)[number];

export interface MicrosoftPlain {
  tenantId?: string;
  clientId?: string;
  siteUrl?: string;
  siteId?: string;
  siteName?: string;
  driveId?: string;
  driveName?: string;
  /** The office account whose own OneDrive holds the files, when no SharePoint library does (Batch 17). */
  account?: string;
}
export interface AiPlain {
  provider?: AiProvider;
  model?: string;
  /** The models the key may use, as the company listed them at the last test (Batch 18). */
  models?: { id: string; label: string; web: boolean }[];
}

export interface ConnectionRow {
  id: string;
  org_id: string;
  campus_id: string;
  kind: ConnectionKind;
  enabled: boolean;
  settings: MicrosoftPlain & AiPlain;
  secret_sealed: string | null;
  secret_hint: string | null;
  secret_set_at: Date | null;
  /** A plain date. The driver may hand it back as a Date at local midnight: read it with `dayOnly`. */
  secret_expires_on: Date | string | null;
  checked_at: Date | null;
  check_ok: boolean | null;
  check_message: string | null;
  updated_by: string | null;
  updated_at: Date;
}

export const connections = (tx: Knex | Knex.Transaction) =>
  tx.withSchema(SCHEMA).table<ConnectionRow>('connections');

/** The server's sealing key, set once at start from `SETTINGS_KEY`. A laptop and the tests use a fixed one. */
let sealingKey: Buffer = Buffer.alloc(32, 7);
export function useSealingKey(key: Buffer): void {
  sealingKey = key;
}

/** How the server reaches Microsoft and the AI. The tests give a pretend one. */
let outbound: FetchLike = fetch;
export function useOutbound(fetchFn: FetchLike): void {
  outbound = fetchFn;
}
export const outboundFetch: FetchLike = (...args) => outbound(...args);

/** What the vault and the AI keep of a connection for a minute; dropped at once when it changes here. */
const kept = new Map<string, { until: number; row: ConnectionRow | undefined }>();
const KEEP_MS = 60_000;
const keptName = (campusId: string, kind: ConnectionKind): string => `${campusId}/${kind}`;
export function forgetConnection(campusId: string, kind: ConnectionKind): void {
  kept.delete(keptName(campusId, kind));
}

export async function connectionOf(
  tx: Knex.Transaction,
  campusId: string,
  kind: ConnectionKind,
): Promise<ConnectionRow | undefined> {
  return connections(tx).where({ campus_id: campusId, kind }).first<ConnectionRow | undefined>();
}

/** The office's connection, read with the office's own scope, kept for a minute. */
export async function keptConnectionOf(
  db: Knex,
  office: { orgId: string; campusId: string },
  kind: ConnectionKind,
  nowMs = Date.now(),
): Promise<ConnectionRow | undefined> {
  const name = keptName(office.campusId, kind);
  const hit = kept.get(name);
  if (hit !== undefined && hit.until > nowMs) return hit.row;
  const row = await inScope(db, { ...office, campusScope: 'SINGLE', allowedCampuses: [] }, (tx) =>
    connectionOf(tx, office.campusId, kind),
  );
  kept.set(name, { until: nowMs + KEEP_MS, row });
  return row;
}

/** The pasted key, opened, or undefined: none pasted, or sealed under another server key. */
export function secretOf(row: ConnectionRow | undefined): string | undefined {
  if (row?.secret_sealed == null) return undefined;
  return unseal(row.secret_sealed, sealingKey);
}

/** The columns a newly pasted key fills. */
export function sealed(plain: string, at: Date) {
  return { secret_sealed: seal(plain, sealingKey), secret_hint: hintOf(plain), secret_set_at: at };
}

const DAY = 86_400_000;

/** What any screen may see of a connection: never the key, only that one is there and its last four letters. */
export function showConnection(row: ConnectionRow | undefined, kind: ConnectionKind, now: Date) {
  const expiresOn = dayOnly(row?.secret_expires_on ?? null);
  const daysLeft =
    expiresOn === null
      ? null
      : Math.floor((Date.parse(`${expiresOn}T00:00:00+05:30`) - now.getTime()) / DAY);
  const opens = row?.secret_sealed != null && secretOf(row) !== undefined;
  return {
    kind,
    enabled: row?.enabled ?? false,
    settings: row?.settings ?? {},
    key: {
      set: row?.secret_sealed != null,
      // A key sealed under another server key cannot be used: it must be pasted again.
      opens,
      hint: row?.secret_hint ?? null,
      setAt: row?.secret_set_at?.toISOString() ?? null,
      expiresOn,
      daysLeft,
    },
    check:
      row?.checked_at == null
        ? null
        : {
            at: row.checked_at.toISOString(),
            ok: row.check_ok === true,
            message: row.check_message,
          },
    updatedAt: row?.updated_at.toISOString() ?? null,
  };
}

/** Opens a sealed key kept in any table (Batch 18: the extra Microsoft accounts for mail). */
export function openSealed(sealedKey: string | null): string | undefined {
  if (sealedKey === null) return undefined;
  return unseal(sealedKey, sealingKey);
}
