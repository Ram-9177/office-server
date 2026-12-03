import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Knex } from 'knex';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  giveLoadRoles,
  loadUsers,
  mintPasses,
  percentile,
  runLoad,
} from '../../scripts/load/harness';
import { CAMPUS } from '../../src/db/seeds/people-and-structure';
import { resetDatabase } from '../../src/db/setup';
import { adminOfTestDb, appOfTestDb } from '../db/support';
import { realApp } from '../support/app';
import { MODULE_ID, NOW, platform } from '../support/passes';

const place = { orgId: CAMPUS.aMain.orgId, campusId: CAMPUS.aMain.id };
const mint = (users: string[]) =>
  mintPasses(platform.privateKey, place, users, { moduleId: MODULE_ID, now: NOW });

let admin: Knex;
let db: Knex;
let server: Server;
let url: string;
const callers = new Map<string, number>();
beforeAll(async () => {
  admin = adminOfTestDb();
  db = appOfTestDb();
  await resetDatabase(admin);
  const app = realApp(db);
  server = createServer((req, res) => {
    const who = req.headers.authorization ?? '';
    callers.set(who, (callers.get(who) ?? 0) + 1);
    app(req, res);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
  await Promise.all([admin.destroy(), db.destroy()]);
});

describe('the 95th percentile and the median', () => {
  it('are the nearest rank: of 1 to 100, the median is 50 and the 95th percentile is 95', () => {
    const times = Array.from({ length: 100 }, (_, at) => 100 - at);
    expect([percentile(times, 0.5), percentile(times, 0.95), percentile(times, 1)]).toEqual([
      50, 95, 100,
    ]);
    expect(percentile([7], 0.95)).toBe(7);
    expect(percentile([3, 1, 2], 0.5)).toBe(2);
  });

  it('with no call timed there is no number to give', () => {
    expect(() => percentile([], 0.5)).toThrow('No call was timed.');
  });
});

describe('the load harness', () => {
  it('runs 1,000 made-up people, each with a pass of their own, and writes down the median and the 95th percentile', async () => {
    const users = loadUsers(1000);
    await giveLoadRoles(admin, place, users, 'records_owner');
    await giveLoadRoles(admin, place, users, 'records_owner'); // run again, it adds nothing
    const passes = mint(users);
    callers.clear();

    const result = await runLoad({ url, path: '/me', passes, atATime: 50 });

    expect(result).toMatchObject({ users: 1000, calls: 1000, failed: 0 });
    expect(result.medianMs).toBeGreaterThan(0);
    expect(result.p95Ms).toBeGreaterThanOrEqual(result.medianMs);
    // Every one of the thousand called, once: no pass was used twice, none was left out.
    expect(callers.size).toBe(1000);
    expect(new Set(callers.values())).toEqual(new Set([1]));
    expect(new Set(passes).size).toBe(1000);
  }, 120_000);

  it('each person calls as often as the rounds say', async () => {
    const passes = mint(loadUsers(20));
    callers.clear();

    const result = await runLoad({ url, path: '/me', passes, rounds: 3, atATime: 5 });

    expect(result).toMatchObject({ users: 20, calls: 60, failed: 0 });
    expect(new Set(callers.values())).toEqual(new Set([3]));
  }, 60_000);

  it('a call that is refused is counted as failed, never as a fast answer', async () => {
    const strangers = mint([
      '0c1e0000-0000-4000-8000-000000000001',
      '0c1e0000-0000-4000-8000-000000000002',
    ]);

    const refused = await runLoad({ url, path: '/me', passes: strangers });
    const nowhere = await runLoad({ url, path: '/no-such-route', passes: mint(loadUsers(2)) });

    expect(refused).toMatchObject({ calls: 2, failed: 2 });
    expect(nowhere).toMatchObject({ calls: 2, failed: 2 });
  }, 60_000);
});
