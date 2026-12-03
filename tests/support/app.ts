import type { Express } from 'express';
import type { Knex } from 'knex';
import { buildApp, type AppParts } from '../../src/app';
import { clockAt, MODULE_ID, platform } from './passes';

/**
 * The real app, built from test parts: the test key pair in place of the platform's, a clock the test
 * can move, and the connection the test hands in.
 */
export function realApp(db: Knex, parts: Partial<AppParts> = {}): Express {
  return buildApp({
    auth: { publicKey: platform.publicKey, moduleId: MODULE_ID },
    clock: clockAt(),
    db,
    ...parts,
  });
}
