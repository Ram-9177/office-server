import type { Knex } from 'knex';
import type { z } from 'zod';

/**
 * The doors to the other teams, as a list in the code.
 *
 * A door is one kind of message that crosses, named `<neighbour>.<kind>` (`store.issued`), with the
 * shape agreed with its owner. A message that comes in also has the work Office does when it takes it.
 * Each neighbour has a folder here, with its doors and the sample messages of its agreement page; each
 * step adds the doors it first needs. Nothing crosses that is not on this list.
 */
export interface DoorContext {
  orgId: string;
  campusId: string;
  /** The moment, by Office's clock. */
  now: Date;
  /** The doors in use, so that taking one message can send another. */
  doors: Doors;
}

export interface InDoor {
  name: string;
  shape: z.ZodType;
  /** What Office does with the message. It runs once for a reference, inside the transaction that takes it. */
  handle(
    tx: Knex.Transaction,
    message: unknown,
    ctx: DoorContext & { reference: string },
  ): Promise<void>;
}

export interface OutDoor {
  name: string;
  shape: z.ZodType;
}

/** A door for a message that comes in. Its work is given the message already checked against its shape. */
export function inDoor<T>(door: {
  name: string;
  shape: z.ZodType<T>;
  handle(tx: Knex.Transaction, message: T, ctx: DoorContext & { reference: string }): Promise<void>;
}): InDoor {
  return {
    name: door.name,
    shape: door.shape,
    // Sound: `receive` checks the message against this door's own shape before it calls this.
    handle: (tx, message, ctx) => door.handle(tx, message as T, ctx),
  };
}

/** A door for a message that goes out. */
export function outDoor<T>(door: { name: string; shape: z.ZodType<T> }): OutDoor {
  return door;
}

export interface Doors {
  in(name: string): InDoor | undefined;
  out(name: string): OutDoor | undefined;
  /** Every neighbour that has a door, in the order of the alphabet. */
  neighbours: readonly string[];
  all: { in: readonly InDoor[]; out: readonly OutDoor[] };
}

/** A slip in the list of doors. It stops the server before it starts. */
export class DoorError extends Error {}

const NAME = /^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$/;

export function defineDoors(source: { in: readonly InDoor[]; out: readonly OutDoor[] }): Doors {
  const index = <D extends { name: string }>(doors: readonly D[], way: string): Map<string, D> => {
    const found = new Map<string, D>();
    for (const door of doors) {
      if (!NAME.test(door.name)) {
        throw new DoorError(
          `"${door.name}" is not the name of a door. A door is named <neighbour>.<kind>, like store.issued.`,
        );
      }
      if (found.has(door.name)) {
        throw new DoorError(`The door "${door.name}" is listed twice among those that ${way}.`);
      }
      found.set(door.name, door);
    }
    return found;
  };
  const coming = index(source.in, 'come in');
  const going = index(source.out, 'go out');
  const neighbours = [...coming.keys(), ...going.keys()].map((name) => name.split('.')[0] ?? '');

  return {
    in: (name) => coming.get(name),
    out: (name) => going.get(name),
    neighbours: [...new Set(neighbours)].sort(),
    all: { in: [...source.in], out: [...source.out] },
  };
}

/** Several lists as one: Office's own doors with the test door of the bench. */
export function joinDoors(...lists: Doors[]): Doors {
  return defineDoors({
    in: lists.flatMap((list) => list.all.in),
    out: lists.flatMap((list) => list.all.out),
  });
}

/** Office's doors. Empty until the first step that needs one. */
export const OFFICE_DOORS = defineDoors({ in: [], out: [] });
