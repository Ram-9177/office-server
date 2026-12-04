import { randomUUID } from 'node:crypto';
import type { Knex } from 'knex';
import type { z } from 'zod';
import type { DoorContext, Doors } from '../doors';

const KEY = /^[a-z][a-z0-9_]*$/;
const UNKNOWN = 'unknown';
const LONGEST_REFERENCE = 200;

/** What became of a message that came in. */
export type Received =
  { outcome: 'handled' } | { outcome: 'repeat' } | { outcome: 'refused'; reason: string };

/** The names of what was wrong in a message. Names only: a value may be about a person. */
function wrongFields(error: z.ZodError): string {
  const names = error.issues.flatMap((issue) => {
    const where = issue.path.join('.');
    if (issue.code === 'unrecognized_keys') {
      return issue.keys.map((key) => (where === '' ? key : `${where}.${key}`));
    }
    return [where === '' ? 'the message itself' : where];
  });
  return [...new Set(names)].sort().join(', ');
}

const text = (value: unknown): string => (typeof value === 'string' ? value : '');

/**
 * Takes a message that came in through a door.
 *
 * It is checked against the shape of its door. A message with no door, no reference, or a wrong or
 * missing field is refused: it is written to the door log, and nothing else changes in the office.
 * Nothing is guessed. A message that is right is handled once: its reference is kept, and the same
 * message a second time is only written to the door log as a repeat.
 *
 * Everything happens in the transaction given, so a message is taken and handled together or not at all.
 */
export async function receive(
  tx: Knex.Transaction,
  doors: Doors,
  envelope: unknown,
  ctx: Omit<DoorContext, 'doors'>,
): Promise<Received> {
  const sent = (typeof envelope === 'object' && envelope !== null ? envelope : {}) as Record<
    string,
    unknown
  >;
  const neighbour = KEY.test(text(sent.neighbour)) ? text(sent.neighbour) : UNKNOWN;
  const type = KEY.test(text(sent.type)) ? text(sent.type) : UNKNOWN;
  const reference = text(sent.reference).trim();
  const place = { org_id: ctx.orgId, campus_id: ctx.campusId, neighbour, type };
  const log = (outcome: 'refused' | 'repeat', reason: string) =>
    tx
      .withSchema('office')
      .table('door_log')
      .insert({
        ...place,
        reference: reference === '' ? null : reference.slice(0, LONGEST_REFERENCE),
        outcome,
        reason,
        at: ctx.now,
      });
  const refuse = async (reason: string): Promise<Received> => {
    await log('refused', reason);
    return { outcome: 'refused', reason };
  };

  const door = doors.in(`${neighbour}.${type}`);
  if (door === undefined) return refuse('Office has no door for this kind of message.');
  if (reference === '' || reference.length > LONGEST_REFERENCE) {
    return refuse('The message has no reference, or one that is too long.');
  }
  const message = door.shape.safeParse(sent.body);
  if (!message.success) return refuse(`Wrong or missing: ${wrongFields(message.error)}.`);

  const taken = await tx
    .withSchema('office')
    .table('inbox')
    .insert({ ...place, reference, body: JSON.stringify(message.data), received_at: ctx.now })
    .onConflict(['org_id', 'campus_id', 'neighbour', 'reference'])
    .ignore()
    .returning<{ id: string }[]>('id');
  if (taken.length === 0) {
    await log('repeat', 'This message came before. It was handled then, and not again.');
    return { outcome: 'repeat' };
  }

  await door.handle(tx, message.data, { ...ctx, doors, reference });
  return { outcome: 'handled' };
}

/**
 * Puts a message in the outbox, to be carried to its neighbour. It waits there if the neighbour is off.
 * It goes in through the transaction of the act that sends it, so an act that fails sends nothing.
 * A message that does not fit the shape of its door is a fault of Office's own, and stops the act.
 */
export async function send(
  tx: Knex.Transaction,
  doors: Doors,
  message: { name: string; body: unknown; businessId?: string | null },
  ctx: Omit<DoorContext, 'doors'>,
): Promise<string> {
  const door = doors.out(message.name);
  if (door === undefined) throw new Error(`Office has no door "${message.name}" to send through.`);
  const body = door.shape.safeParse(message.body);
  if (!body.success) {
    throw new Error(
      `A message for "${message.name}" does not fit its door: ${wrongFields(body.error)}.`,
    );
  }
  const [neighbour = '', type = ''] = message.name.split('.');
  const reference = randomUUID();
  await tx
    .withSchema('office')
    .table('outbox')
    .insert({
      org_id: ctx.orgId,
      campus_id: ctx.campusId,
      business_id: message.businessId ?? null,
      neighbour,
      type,
      reference,
      body: JSON.stringify(body.data),
      queued_at: ctx.now,
    });
  return reference;
}

/** A message that has just gone. */
export interface Carried {
  id: string;
  type: string;
  reference: string;
  body: unknown;
}

/**
 * Takes every waiting message of one neighbour to go, in the order they were queued, and marks each
 * as gone. A message goes once: two carriers at the same moment cannot both take it.
 */
export async function carry(
  tx: Knex.Transaction,
  neighbour: string,
  now: Date,
): Promise<Carried[]> {
  const gone = await tx
    .withSchema('office')
    .table('outbox')
    .where({ neighbour })
    .whereNull('carried_at')
    .update({ carried_at: now, updated_at: now })
    .returning<(Carried & { seq: string })[]>(['id', 'seq', 'type', 'reference', 'body']);
  return gone
    .sort((a, b) => Number(BigInt(a.seq) - BigInt(b.seq)))
    .map(({ id, type, reference, body }) => ({ id, type, reference, body }));
}
