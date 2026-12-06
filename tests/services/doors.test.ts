import type { Knex } from 'knex';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { inScope } from '../../src/db/scope';
import { PERSON } from '../../src/db/seeds/people-and-structure';
import { resetDatabase } from '../../src/db/setup';
import { BENCH_DOORS, SAMPLES } from '../../src/dev/ping-door';
import { defineDoors, DoorError, inDoor, joinDoors, OFFICE_DOORS, outDoor } from '../../src/doors';
import { carry, receive, send } from '../../src/services/doors';
import { adminOfTestDb, appOfTestDb, scopeOf } from '../db/support';
import { NOW } from '../support/passes';

type Person = (typeof PERSON)[keyof typeof PERSON];
interface Row {
  neighbour: string;
  type: string;
  reference: string | null;
  body: { note?: string; answers?: string };
  received_at: Date;
  carried_at: Date | null;
  outcome: string;
  reason: string;
}

let admin: Knex;
let db: Knex;
beforeAll(async () => {
  admin = adminOfTestDb();
  db = appOfTestDb();
  await resetDatabase(admin);
});
afterAll(async () => {
  await Promise.all([admin.destroy(), db.destroy()]);
});

const ctxOf = (person: Person) => ({ orgId: person.orgId, campusId: person.campusId, now: NOW });
const take = (envelope: unknown, person: Person = PERSON.anand, doors = BENCH_DOORS) =>
  inScope(db, scopeOf(person), (tx) => receive(tx, doors, envelope, ctxOf(person)));
const seen = (table: string, person: Person = PERSON.anand) =>
  inScope(db, scopeOf(person), (tx) =>
    tx.withSchema('office').table(table).orderBy('seq').select<Row[]>('*'),
  );
const took = async (reference: string, person: Person = PERSON.anand) =>
  (await seen('inbox', person)).filter((row) => row.reference === reference);
const answersTo = async (reference: string, person: Person = PERSON.anand) =>
  (await seen('outbox', person)).filter((row) => row.body.answers === reference);
const logged = async (reference: string | null, person: Person = PERSON.anand) =>
  (await seen('door_log', person)).filter((row) => row.reference === reference);
const ping = (reference: string) => ({ ...SAMPLES.right, reference });

describe('a message that comes in', () => {
  it('the worked example: a ping is taken, and the answer of Office waits in the outbox', async () => {
    expect(await take(ping('ping-1'))).toEqual({ outcome: 'handled' });

    const [inbox, ...more] = await took('ping-1');
    expect(more).toHaveLength(0);
    expect(inbox).toMatchObject({
      neighbour: 'bench',
      type: 'ping',
      body: { note: 'Hello from the bench' },
      received_at: NOW,
    });
    expect(await answersTo('ping-1')).toMatchObject([
      {
        neighbour: 'bench',
        type: 'pong',
        carried_at: null,
        body: { note: 'Office got: Hello from the bench' },
      },
    ]);
  });

  it('the same message a second time is handled once, and logged as a repeat', async () => {
    await take(ping('ping-twice'));

    expect(await take(ping('ping-twice'))).toEqual({ outcome: 'repeat' });
    expect(await take(ping('ping-twice'))).toEqual({ outcome: 'repeat' });

    expect(await took('ping-twice')).toHaveLength(1);
    expect(await answersTo('ping-twice')).toHaveLength(1);
    expect((await logged('ping-twice')).map((row) => row.outcome)).toEqual(['repeat', 'repeat']);
  });

  it('a field misspelt: refused, logged in names and never in values, nothing changed (EC-X5-03)', async () => {
    const wrong = {
      ...SAMPLES.wrong,
      reference: 'ping-wrong',
      body: { nte: 'room Zebra, phone Quokka' },
    };

    expect(await take(wrong)).toEqual({
      outcome: 'refused',
      reason: 'Wrong or missing: note, nte.',
    });

    expect(await took('ping-wrong')).toHaveLength(0);
    expect(await answersTo('ping-wrong')).toHaveLength(0);
    const [log] = await logged('ping-wrong');
    expect(log).toMatchObject({ neighbour: 'bench', type: 'ping', outcome: 'refused' });
    // Words that can be in no id and no time, so that only a leaked value can match.
    expect(JSON.stringify(log)).not.toMatch(/Zebra|Quokka/);
  });

  it('no door for it, no reference, or not a message at all: refused and logged, never guessed', async () => {
    const noDoor = 'Office has no door for this kind of message.';
    expect(await take({ neighbour: 'store', type: 'issued', reference: 'st-1', body: {} })).toEqual(
      { outcome: 'refused', reason: noDoor },
    );
    expect(await logged('st-1')).toMatchObject([{ neighbour: 'store', type: 'issued' }]);

    // A name that is not a key is never written down as it came.
    expect(await take({ neighbour: 'x; drop table', type: 7, reference: 'odd-1' })).toMatchObject({
      outcome: 'refused',
    });
    expect(await logged('odd-1')).toMatchObject([{ neighbour: 'unknown', type: 'unknown' }]);

    for (const envelope of [SAMPLES.right, { ...SAMPLES.right, reference: 'r'.repeat(201) }]) {
      expect(await take(envelope)).toEqual({
        outcome: 'refused',
        reason: 'The message has no reference, or one that is too long.',
      });
    }
    for (const envelope of ['hello', null, 42, []]) {
      expect(await take(envelope)).toEqual({ outcome: 'refused', reason: noDoor });
    }
  });

  it('taking it and handling it are one: if the work fails, the message was not taken', async () => {
    const failing = defineDoors({
      in: [
        inDoor({
          name: 'bench.ping',
          shape: z.strictObject({ note: z.string() }),
          handle: () => Promise.reject(new Error('the work failed')),
        }),
      ],
      out: [],
    });

    await expect(take(ping('ping-fails'), PERSON.anand, failing)).rejects.toThrow(
      'the work failed',
    );
    expect(await took('ping-fails')).toHaveLength(0);
    // So the sender can send it again, and this time it is handled.
    expect(await take(ping('ping-fails'))).toEqual({ outcome: 'handled' });
  });

  it('another campus and another organisation see none of it; the same reference there is another message', async () => {
    await take(ping('ping-shared'));

    for (const other of [PERSON.meena, PERSON.ravi]) {
      expect(await seen('inbox', other)).toHaveLength(0);
      expect(await seen('outbox', other)).toHaveLength(0);
      expect(await seen('door_log', other)).toHaveLength(0);
    }
    expect(await take(ping('ping-shared'), PERSON.meena)).toEqual({ outcome: 'handled' });
    expect(await took('ping-shared', PERSON.meena)).toHaveLength(1);
    expect(await took('ping-shared')).toHaveLength(1);
  });
});

describe('a message that goes out', () => {
  const carryAs = (person: Person = PERSON.anand) =>
    inScope(db, scopeOf(person), (tx) => carry(tx, 'bench', NOW));

  it('waits until it is carried, goes in the order it was queued, and goes once', async () => {
    await carryAs();
    await take(ping('out-1'));
    await take(ping('out-2'));

    const gone = await carryAs();

    expect(gone.map((message) => (message.body as { answers: string }).answers)).toEqual([
      'out-1',
      'out-2',
    ]);
    expect(await answersTo('out-1')).toMatchObject([{ carried_at: NOW }]);
    expect(await carryAs()).toEqual([]);
  });

  it('two carriers at the same moment: the message goes with one of them', async () => {
    await take(ping('out-race'));

    const [one, other] = await Promise.all([carryAs(), carryAs()]);

    expect([...one, ...other]).toHaveLength(1);
  });

  it('a carrier of one campus takes nothing of another', async () => {
    await carryAs(PERSON.meena); // what waited in her own campus goes first
    await take(ping('out-campus'));

    expect(await carryAs(PERSON.meena)).toEqual([]);
    expect(await carryAs()).toHaveLength(1);
  });

  it('a message that does not fit its door stops the act that sends it, and nothing is queued', async () => {
    const sending = (name: string, body: unknown) =>
      inScope(db, scopeOf(PERSON.anand), (tx) =>
        send(tx, BENCH_DOORS, { name, body }, ctxOf(PERSON.anand)),
      );
    const before = (await seen('outbox')).length;

    await expect(sending('bench.pong', { note: 7 })).rejects.toThrow(
      'A message for "bench.pong" does not fit its door: answers, note.',
    );
    await expect(sending('store.requisition', {})).rejects.toThrow('no door "store.requisition"');
    expect(await seen('outbox')).toHaveLength(before);
  });
});

describe('what came in and what was refused is never rewritten', () => {
  const asApp = (statement: string) =>
    inScope(db, scopeOf(PERSON.anand), (tx) => tx.raw(statement));
  const asOwner = (statement: string) =>
    inScope(admin, scopeOf(PERSON.anand), (tx) => tx.raw(statement));

  it('the API has no right to change or remove a row of the inbox or the door log', async () => {
    await take(ping('kept-1'));
    await take(ping('kept-1'));

    for (const statement of [
      `update office.inbox set body = '{}'`,
      `delete from office.inbox`,
      `update office.door_log set reason = 'nothing happened'`,
      `delete from office.door_log`,
      `truncate office.inbox`,
    ]) {
      await expect(asApp(statement), statement).rejects.toThrow(/permission denied/);
    }
  });

  it('nor has anyone else: the owner of the tables is refused too', async () => {
    for (const statement of [
      `update office.inbox set body = '{}'`,
      `delete from office.door_log`,
    ]) {
      await expect(asOwner(statement), statement).rejects.toThrow();
    }
    expect(await took('kept-1')).toHaveLength(1);
  });

  it('of a message that waits, the API may only say that it has gone', async () => {
    await take(ping('kept-2'));

    for (const statement of [
      `update office.outbox set body = '{}'`,
      `update office.outbox set reference = 'another'`,
      `delete from office.outbox`,
    ]) {
      await expect(asApp(statement), statement).rejects.toThrow(/permission denied/);
    }
    await expect(asApp(`update office.outbox set carried_at = now()`)).resolves.toBeDefined();
  });
});

describe('the list of doors', () => {
  const door = (name: string) => outDoor({ name, shape: z.strictObject({}) });

  it('Office has no door of its own yet; the bench adds its test door', () => {
    expect(OFFICE_DOORS.neighbours).toEqual([]);
    expect(joinDoors(OFFICE_DOORS, BENCH_DOORS).neighbours).toEqual(['bench']);
    expect(BENCH_DOORS.in('bench.ping')).toBeDefined();
    expect(BENCH_DOORS.in('bench.pong')).toBeUndefined();
    expect(BENCH_DOORS.out('bench.pong')).toBeDefined();
  });

  it('a slip in a name, or a door listed twice, stops the server before it starts', () => {
    for (const name of [
      'store',
      'Store.issued',
      'store.issued.again',
      'store.',
      '.issued',
      'store issued',
    ]) {
      expect(() => defineDoors({ in: [], out: [door(name)] }), name).toThrow(DoorError);
    }
    expect(() =>
      defineDoors({ in: [], out: [door('store.issued'), door('store.issued')] }),
    ).toThrow('listed twice');
    expect(() => joinDoors(BENCH_DOORS, BENCH_DOORS)).toThrow(DoorError);
  });
});
