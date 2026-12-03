import { z } from 'zod';
import { defineDoors, inDoor, outDoor } from '../doors';
import { send } from '../services/doors';

/**
 * The bench's test message, for development and tests only. Office's own list of doors has none yet,
 * so this pair shows that the doors work: a "ping" comes in from a made-up neighbour called `bench`,
 * and Office answers with a "pong" that waits in the outbox until it is carried.
 * It is never part of Office's own doors, and never ships.
 */
export const BENCH = 'bench';

const ping = z.strictObject({ note: z.string().trim().min(1).max(80) });
const pong = z.strictObject({ note: z.string(), answers: z.string() });

export const BENCH_DOORS = defineDoors({
  in: [
    inDoor({
      name: `${BENCH}.ping`,
      shape: ping,
      async handle(tx, message, ctx) {
        await send(
          tx,
          ctx.doors,
          {
            name: `${BENCH}.pong`,
            body: { note: `Office got: ${message.note}`, answers: ctx.reference },
          },
          ctx,
        );
      },
    }),
  ],
  out: [outDoor({ name: `${BENCH}.pong`, shape: pong })],
});

/** The sample messages of this door: one that is right, and one with a field misspelt. */
export const SAMPLES = {
  right: { neighbour: BENCH, type: 'ping', body: { note: 'Hello from the bench' } },
  wrong: { neighbour: BENCH, type: 'ping', body: { nte: 'Hello from the bench' } },
};
