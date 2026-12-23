import type { Knex } from 'knex';
import type { Permission, Place } from '../access';
import type { Vault } from '../vault';
import { lookInInbox } from './arrivals';
import { lookInWorking } from './revisions';
import { readStaleTexts } from './texts';
import { PAPERS_A_BEAT, readingSeconds } from './beat-jobs';

export interface SyncTickResult {
  arrived: number;
  changed: number;
  left: number;
  versions: number;
  strays: number;
  missing: number;
  read: number;
  checkedAt: string;
}

export interface RoomSyncState {
  room: string;
  checkedAt: string;
  hasCursor: boolean;
}

/**
 * Runs one full vault sync tick: pulls new/changed Inbox arrivals, picks up Word/Excel versions
 * saved directly in the Working room, and re-extracts search text for changed papers.
 */
export async function runSyncTick(
  tx: Knex.Transaction,
  vault: Vault,
  office: { orgId: string; campusId: string },
  at: Date,
  access: { may: (permission: Permission, place: Place) => boolean },
): Promise<SyncTickResult> {
  const seen = await lookInInbox(tx, vault, office, at, access);
  const worked = await lookInWorking(tx, vault, office, at);
  // Batch 37: the heartbeat reads new files for two thirds of its reading time each minute, not three
  // heavy ones: 80,000 old files took weeks that way. The rest of the time is for the versions.
  const budget = await readingSeconds(tx, office.campusId, at);
  const read = await readStaleTexts(
    tx,
    vault,
    office.campusId,
    at,
    PAPERS_A_BEAT,
    performance.now() + (budget * 1000 * 2) / 3,
  );
  return {
    ...seen,
    ...worked,
    read,
    checkedAt: at.toISOString(),
  };
}

/** Reports the last time each room was synced with the vault. */
export async function readSyncStatus(
  tx: Knex.Transaction,
  campusId: string,
): Promise<{ rooms: RoomSyncState[] }> {
  const rows = await tx
    .withSchema('office')
    .table('sync_state')
    .where('campus_id', campusId)
    .orderBy('room', 'asc')
    .select<{ room: string; checked_at: Date; vault_cursor: string | null }[]>(
      'room',
      'checked_at',
      'vault_cursor',
    );
  return {
    rooms: rows.map((row) => ({
      room: row.room,
      checkedAt: row.checked_at.toISOString(),
      hasCursor: row.vault_cursor !== null && row.vault_cursor !== '',
    })),
  };
}
