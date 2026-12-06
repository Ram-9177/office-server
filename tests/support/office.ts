import type { Express } from 'express';
import type { Knex } from 'knex';
import request, { type Response } from 'supertest';
import { PERSON } from '../../src/db/seeds/people-and-structure';
import { CAMPUS } from '../../src/db/seeds/people-and-structure';
import type { Vault, Vaults } from '../../src/vault';
import { realApp, testVaults } from './app';
import { NOW, passFor } from './passes';

type Person = (typeof PERSON)[keyof typeof PERSON];

/** What a refused call answers with: the status, the short code, and the sentence the person reads. */
/** Why a paper leaves, as every download, print, mail and share now says (Batch 19). */
export const REASON = { pick: 'For our records', note: 'A copy for the office file' };

export const no = (res: Response): [number, string, string] => {
  const body = res.body as { code: string; error: string };
  return [res.status, body.code, body.error];
};

/**
 * The real app, with the office's own routes and catalogue, and the calls a test makes against it as
 * one of the made-up people. Every call carries a good pass for that person.
 */
export function office(db: Knex, parts: Parameters<typeof realApp>[1] = {}) {
  const app: Express = realApp(db, parts);
  const as = (person: Person, at: Date = NOW) => {
    const signed = (call: request.Test, role?: string) => {
      void call.set('Authorization', `Bearer ${passFor(person, at)}`);
      if (role !== undefined) void call.set('x-office-role', role);
      return call;
    };
    return {
      get: (address: string, role?: string) => signed(request(app).get(address), role),
      post: (address: string, body: object = {}, role?: string) =>
        signed(request(app).post(address).send(body), role),
      patch: (address: string, body: object = {}, role?: string) =>
        signed(request(app).patch(address).send(body), role),
      put: (address: string, body: object = {}, role?: string) =>
        signed(request(app).put(address).send(body), role),
      delete: (address: string, role?: string) => signed(request(app).delete(address), role),
      /** Drops a file into the Inbox: its bytes, sent as they are, under the name it has on the computer. */
      drop: (name: string, bytes: Buffer | string, keep: { private?: boolean } = {}) =>
        signed(
          request(app)
            .post(
              `/inbox/files?name=${encodeURIComponent(name)}${keep.private === true ? '&private=true' : ''}`,
            )
            .set('Content-Type', 'application/octet-stream')
            .send(typeof bytes === 'string' ? Buffer.from(bytes) : bytes),
        ),
      /** Sends a file's bytes, as they are, to an address that takes a file. */
      upload: (address: string, bytes: Buffer | string) =>
        signed(
          request(app)
            .post(address)
            .set('Content-Type', 'application/octet-stream')
            .send(typeof bytes === 'string' ? Buffer.from(bytes) : bytes),
        ),
      /** Fetches a file: the answer's body is its bytes. */
      fetch: (address: string) =>
        signed(request(app).get(address))
          .buffer(true)
          .parse((res, done) => {
            const parts: Buffer[] = [];
            res.on('data', (part: Buffer) => parts.push(part));
            res.on('end', () => done(null, Buffer.concat(parts)));
          }),
    };
  };
  return { app, as };
}

/** The rows of a paged answer, as the names (or another field) a test compares. */
export const column = <T = string>(res: Response, field = 'name'): T[] =>
  (res.body as { rows: Record<string, T>[] }).rows.map((row) => row[field] as T);

/** The vault of the head office in this test file: to look at what the app did, or to save into it as Word does. */
export const headOfficeVault = (): Vault =>
  testVaults.of({ orgId: CAMPUS.aMain.orgId, campusId: CAMPUS.aMain.id });

/** The vaults the test app uses, for a heartbeat that runs beside it. */
export const testVaultsForTick = (): Vaults => testVaults;
