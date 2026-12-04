import { createPrivateKey, type KeyObject } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import express, { Router } from 'express';
import type { Knex } from 'knex';
import { z } from 'zod';
import { DEV_KEY_FILES, mintPass } from '../auth';
import type { Clock } from '../clock';
import { CAMPUS, PERSON, ORG } from '../db/seeds/people-and-structure';
import { joinDoors, OFFICE_DOORS } from '../doors';
import { parseInput } from '../http/input';
import { fileStore, openBench } from './bench';
import type { BenchParts } from './bench-routes';
import { BENCH_DOORS } from './ping-door';

/**
 * The stand-in for UOS's sign-in, for development only (build guide §3.4).
 *
 * UOS signs people in; Office never does. While Office is built on its own, the web app's dev page
 * asks these two addresses who the made-up people are, and for a pass for one of them. They need no
 * pass themselves, so they exist only where `NODE_ENV` is `development` and this machine holds its own
 * practice key pair. Production has no private key, and never mounts them. They never ship.
 */
export interface DevParts {
  /** This machine's practice private key (`npm run auth:keys`). */
  privateKey: KeyObject;
  /** The test bench: its clock, its neighbours and its reset. Without it, there is only the sign-in stand-in. */
  bench?: BenchParts;
}

/**
 * The dev parts for this run, or nothing. Only a development server gets them, and only if the practice
 * key pair is there. Whatever files a production machine holds, it gets nothing.
 */
export function devPartsFor(
  nodeEnv: string,
  root: string,
  /** Opens the admin login of the practice database, which the bench needs. Without it: no bench. */
  openAdmin?: () => Knex,
): DevParts | undefined {
  if (nodeEnv !== 'development') return undefined;
  const file = path.join(root, DEV_KEY_FILES.privateKey);
  if (!existsSync(file)) return undefined;
  const privateKey = createPrivateKey(readFileSync(file, 'utf8'));
  if (openAdmin === undefined) return { privateKey };
  return {
    privateKey,
    bench: {
      bench: openBench(fileStore(path.join(root, BENCH_FILE))),
      admin: openAdmin(),
      doors: joinDoors(OFFICE_DOORS, BENCH_DOORS),
    },
  };
}

/** Where the bench keeps what it remembers, beside the code. `.bench/` is never in Git. */
export const BENCH_FILE = '.bench/state.json';

const people = Object.entries(PERSON).map(([key, person]) => ({
  key,
  name: person.name,
  campus: Object.values(CAMPUS).find((campus) => campus.id === person.campusId)?.name ?? '',
  organisation: person.orgId === ORG.a ? 'First organisation' : 'Second organisation',
}));

const askedFor = z.strictObject({
  person: z.enum(Object.keys(PERSON) as [string, ...string[]], {
    error: 'Pick one of the made-up people.',
  }),
});

export function devRouter(parts: DevParts & { moduleId: string; clock: Clock }): Router {
  const router = Router();

  router.get('/people', (_req, res) => {
    res.json({ people });
  });

  router.post('/pass', express.json({ limit: '10kb' }), (req, res) => {
    const { person: key } = parseInput(askedFor, req.body);
    const person = PERSON[key as keyof typeof PERSON];
    const pass = mintPass(
      parts.privateKey,
      {
        userId: person.id,
        orgId: person.orgId,
        campusId: person.campusId,
        campusScope: 'SINGLE',
      },
      { moduleId: parts.moduleId, now: parts.clock.now() },
    );
    res.json({ pass });
  });

  return router;
}
