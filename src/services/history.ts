import type { Knex } from 'knex';
import type { Grant, Permission, Place } from '../access';

/** One act, as the history keeps it (law 8): who, the role used, where, when, what was done, and what changed. */
export interface HistoryEntry {
  orgId: string;
  place: Place;
  /** When, by Office's clock. */
  at: Date;
  actorId: string;
  /** The role the act was done as. */
  as: Grant;
  /** What was done: the permission the route asked for. */
  act: Permission;
  /** The kind of record the act was on, as a key: `requisition`. */
  recordType: string;
  recordId: string;
  /** What changed, as names and values. An act decides what it puts here; never a pass or a password. */
  change: Record<string, unknown>;
}

/**
 * Adds one row to the history. This is the only place that writes it, and it only ever adds:
 * the database refuses every change and every removal, whoever asks.
 * It writes through the transaction of the act, so an act that fails leaves no row here either.
 */
export async function writeHistory(tx: Knex.Transaction, entry: HistoryEntry): Promise<void> {
  await tx
    .withSchema('office')
    .table('history')
    .insert({
      org_id: entry.orgId,
      campus_id: entry.place.campusId,
      business_id: entry.place.businessId,
      at: entry.at,
      actor_id: entry.actorId,
      role: entry.as.role,
      assignment_id: entry.as.assignmentId,
      act: entry.act,
      record_type: entry.recordType,
      record_id: entry.recordId,
      change: JSON.stringify(entry.change),
    });
}
