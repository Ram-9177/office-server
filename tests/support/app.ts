import type { Express } from 'express';
import type { Knex } from 'knex';
import { buildApp, type AppParts } from '../../src/app';
import { standinVaults } from '../../src/vault/standin';
import { clockAt, MODULE_ID, platform, scratchFolder } from './passes';

/**
 * The vault of a test file: the stand-in, in a folder of its own. Every app the file builds shares it,
 * so a file dropped through one call is there for the next. A test may also put a file in it directly,
 * the way Word saves into the shared account.
 */
export const testVaults = standinVaults(scratchFolder());

/**
 * The real app, built from test parts: the test key pair in place of the platform's, a clock the test
 * can move, and the connection the test hands in.
 */
export function realApp(db: Knex, parts: Partial<AppParts> = {}): Express {
  return buildApp({
    auth: { publicKey: platform.publicKey, moduleId: MODULE_ID },
    clock: clockAt(),
    db,
    vault: testVaults,
    ...parts,
  });
}
