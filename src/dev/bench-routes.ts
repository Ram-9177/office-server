import type { KeyObject } from 'node:crypto';
import { Router, type Request, type RequestHandler, type Response } from 'express';
import type { Knex } from 'knex';
import { z } from 'zod';
import { mintPass, type PassUser } from '../auth';
import { inScope } from '../db/scope';
import { resetDatabase } from '../db/setup';
import type { Doors } from '../doors';
import { Refusal } from '../http/errors';
import { input, parseInput } from '../http/input';
import { carry, receive } from '../services/doors';
import type { Bench } from './bench';
import { SAMPLES } from './ping-door';

/**
 * The test bench, for development only. It plays the neighbours Office does not have yet, and holds
 * the two things a tester needs: the clock, and one action that puts everything back.
 *
 * It plays only the neighbour, never the office: it edits a copy as its owner would, hands a message
 * in, and carries what waits in the outbox when the neighbour is on. It sits behind the pass check, so
 * it works for the made-up person who is signed in, in their organisation and campus, and no further.
 * It is mounted only where the dev parts are, so it never ships.
 */
export interface BenchParts {
  bench: Bench;
  /** The admin login: the bench resets the practice database, and edits the copies as their owners would. */
  admin: Knex;
  /** Office's doors, with the bench's test door. */
  doors: Doors;
}

const LAST = 20;
const clockAsked = z.strictObject({ at: z.iso.datetime({ offset: true }).nullable() });
const switchAsked = z.strictObject({ off: z.boolean() });
const nameAsked = z.strictObject({ name: z.string().trim().min(1).max(80).nullable() });
const idAsked = z.strictObject({ id: input.id() });

export function benchRouter(
  parts: BenchParts & { db: Knex; privateKey: KeyObject; moduleId: string },
): Router {
  const { bench, admin, doors, db } = parts;
  const router = Router();

  const run =
    (work: (user: PassUser, req: Request, res: Response) => Promise<void>): RequestHandler =>
    (req, res, next) => {
      if (req.user === undefined) {
        next(new Error('The bench must sit behind the pass check.'));
        return;
      }
      work(req.user, req, res).catch(next);
    };
  /** A pass for the same person by the bench clock, so that moving the clock signs nobody out. */
  const passOf = (user: PassUser): string =>
    mintPass(
      parts.privateKey,
      { userId: user.userId, orgId: user.orgId, campusId: user.campusId, campusScope: 'SINGLE' },
      { moduleId: parts.moduleId, now: bench.clock.now() },
    );
  const clockNow = () => ({
    now: bench.clock.now().toISOString(),
    standsAt: bench.clock.standsAt()?.toISOString() ?? null,
  });
  /** The bench is the carrier too: what waits for a neighbour that is on goes now, each message once. */
  const carryWaiting = async (tx: Knex.Transaction): Promise<number> => {
    let gone = 0;
    for (const neighbour of doors.neighbours) {
      if (bench.isOff(neighbour)) continue;
      for (const message of await carry(tx, neighbour, bench.clock.now())) {
        bench.deliver(neighbour, message.reference);
        gone += 1;
      }
    }
    return gone;
  };
  const newest = (tx: Knex.Transaction, table: string, columns: string[]) =>
    tx.withSchema('office').table(table).orderBy('seq', 'desc').limit(LAST).select(columns);

  router.get(
    '/',
    run(async (user, _req, res) => {
      const seen = await inScope(db, user, async (tx) => ({
        inbox: await newest(tx, 'inbox', ['neighbour', 'type', 'reference', 'received_at']),
        outbox: await newest(tx, 'outbox', [
          'id',
          'neighbour',
          'type',
          'reference',
          'queued_at',
          'carried_at',
        ]),
        log: await newest(tx, 'door_log', [
          'neighbour',
          'type',
          'reference',
          'outcome',
          'reason',
          'at',
        ]),
        people: await tx
          .withSchema('office')
          .table('shadow_users')
          .where('campus_id', user.campusId)
          .orderBy('display_name')
          .select('id', 'display_name as name'),
      }));
      res.json({
        clock: clockNow(),
        neighbours: doors.neighbours.map((name) => ({ name, off: bench.isOff(name) })),
        samples: SAMPLES,
        ...seen,
      });
    }),
  );

  router.post(
    '/clock',
    run((user, req, res) => {
      const { at } = parseInput(clockAsked, req.body);
      bench.setClock(at === null ? null : new Date(at));
      res.json({ clock: clockNow(), pass: passOf(user) });
      return Promise.resolve();
    }),
  );

  router.post(
    '/reset',
    run(async (user, _req, res) => {
      await resetDatabase(admin);
      bench.reset();
      res.json({ clock: clockNow(), pass: passOf(user) });
    }),
  );

  router.post(
    '/neighbours/:name',
    run(async (user, req, res) => {
      const name = req.params.name ?? '';
      if (!doors.neighbours.includes(name)) {
        throw new Refusal(404, 'NOT_FOUND', 'The bench plays no neighbour of that name.');
      }
      const { off } = parseInput(switchAsked, req.body);
      bench.setOff(name, off);
      const carried = off ? 0 : await inScope(db, user, carryWaiting);
      res.json({ name, off, carried });
    }),
  );

  router.post(
    '/inbox',
    run(async (user, req, res) => {
      const answer = await inScope(db, user, async (tx) => {
        const received = await receive(tx, doors, req.body, {
          orgId: user.orgId,
          campusId: user.campusId,
          now: bench.clock.now(),
        });
        return { ...received, carried: await carryWaiting(tx) };
      });
      res.json(answer);
    }),
  );

  router.post(
    '/outbox/:id/again',
    run(async (user, req, res) => {
      const { id } = parseInput(idAsked, req.params);
      const message = await inScope(db, user, (tx) =>
        tx
          .withSchema('office')
          .table('outbox')
          .where({ id })
          .first<{ neighbour: string; reference: string; carried_at: Date | null } | undefined>(
            'neighbour',
            'reference',
            'carried_at',
          ),
      );
      if (message === undefined) {
        throw new Refusal(404, 'NOT_FOUND', 'There is no such message in the outbox.');
      }
      if (message.carried_at === null) {
        throw new Refusal(
          409,
          'STILL_WAITING',
          'This message is still waiting. It has not gone once yet.',
        );
      }
      res.json({ taken: bench.deliver(message.neighbour, message.reference) });
    }),
  );

  router.put(
    '/people/:id',
    run(async (user, req, res) => {
      const { id } = parseInput(idAsked, req.params);
      const { name } = parseInput(nameAsked, req.body);
      // As the owner of the copy would: with the admin login, and still only inside the caller's campus.
      const changed = await inScope(admin, user, (tx) => {
        const person = tx
          .withSchema('office')
          .table('shadow_users')
          .where({ id, campus_id: user.campusId });
        return name === null ? person.delete() : person.update({ display_name: name });
      });
      if (changed === 0) {
        throw new Refusal(404, 'NOT_FOUND', 'There is no such person in the copy of this campus.');
      }
      res.json({ id, name });
    }),
  );

  return router;
}
