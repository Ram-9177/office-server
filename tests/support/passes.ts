import { generateKeyPairSync, sign as signBytes, type KeyObject } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import express, { type Express } from 'express';
import { mintPass, passUser, requirePass, type RefusedBecause } from '../../src/auth';
import type { Clock } from '../../src/clock';
import { PERSON } from '../../src/db/seeds/people-and-structure';

/** The module id of the tests: what a laptop uses. */
export const MODULE_ID = 'office';

/** The worked Wednesday of the BRD, ten minutes before the count is committed. */
export const NOW = new Date('2026-11-11T08:50:00+05:30');

export interface KeyPair {
  privateKey: KeyObject;
  publicKey: KeyObject;
  publicPem: string;
  privatePem: string;
}

/** A new RSA key pair, made for this test run only. */
export function makeKeyPair(bits = 2048): KeyPair {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: bits });
  return {
    privateKey,
    publicKey,
    publicPem: publicKey.export({ type: 'spki', format: 'pem' }).toString(),
    privatePem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
  };
}

/** The key pair that stands for the platform in these tests, and another one that does not. */
export const platform = makeKeyPair();
export const stranger = makeKeyPair();

/** A folder of its own for files a test writes. */
export function scratchFolder(): string {
  return mkdtempSync(path.join(tmpdir(), 'office-test-'));
}

/** Writes the platform's public key to a file, as `AUTH_PUBLIC_KEY_PATH` expects it. Gives the path. */
export function publicKeyFile(pem = platform.publicPem): string {
  const file = path.join(scratchFolder(), 'public.pem');
  writeFileSync(file, pem);
  return file;
}

/** A clock a test can move. */
export function clockAt(start: Date = NOW): Clock & { set(date: Date): void } {
  let now = start;
  return {
    now: () => now,
    set(date: Date) {
      now = date;
    },
  };
}

type Person = (typeof PERSON)[keyof typeof PERSON];

/** A good pass for a made-up person, minted the way the dev script mints it. */
export function passFor(person: Person = PERSON.anand, now: Date = NOW): string {
  return mintPass(
    platform.privateKey,
    { userId: person.id, orgId: person.orgId, campusId: person.campusId, campusScope: 'SINGLE' },
    { moduleId: MODULE_ID, now },
  );
}

/** The claims of a good pass for Anand, for a test to bend one of them. */
export function claims(now: Date = NOW): Record<string, unknown> {
  const issued = Math.floor(now.getTime() / 1000);
  return {
    sub: PERSON.anand.id,
    org_id: PERSON.anand.orgId,
    campus_id: PERSON.anand.campusId,
    campus_scope: 'SINGLE',
    module_id: MODULE_ID,
    token_type: 'scoped',
    iat: issued,
    exp: issued + 15 * 60,
  };
}

/**
 * Signs any claims the platform's way: RS256, and nothing added or taken away.
 * A test uses it to make a pass that is wrong in exactly one thing. It is done by hand here, because
 * the pass library would quietly add an issue time to a pass that has none.
 */
export function sign(
  payload: Record<string, unknown>,
  key: KeyObject = platform.privateKey,
): string {
  const part = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const signed = `${part({ alg: 'RS256', typ: 'JWT' })}.${part(payload)}`;
  return `${signed}.${signBytes('RSA-SHA256', Buffer.from(signed), key).toString('base64url')}`;
}

/** What was heard about refused passes: the reason, in the order they came. Never the pass itself. */
export interface Watch {
  reasons: RefusedBecause[];
}

/** A small app: the pass check, then one route that says who is calling. */
export function appBehindThePassCheck(
  clock: Clock = clockAt(),
  watch: Watch = { reasons: [] },
): Express {
  const app = express();
  app.use(
    requirePass({
      publicKey: platform.publicKey,
      moduleId: MODULE_ID,
      clock,
      onRefused: (because) => watch.reasons.push(because),
    }),
  );
  app.get('/who', (req, res) => {
    res.json(passUser(req));
  });
  return app;
}

/** The claims of a good pass with one field left out altogether. */
export function claimsWithout(field: string, now: Date = NOW): Record<string, unknown> {
  const all = claims(now);
  delete all[field];
  return all;
}
