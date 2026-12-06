import { createPrivateKey } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { DEV_KEY_FILES } from '../../src/auth';
import { loadConfig, loadDbLocalSettings } from '../../src/config';
import { connectAsAdmin } from '../../src/db/knex';
import { CAMPUS } from '../../src/db/seeds/people-and-structure';
import { loadEnv, ROOT, run } from '../db/lib/run';
import { giveLoadRoles, loadUsers, mintPasses, runLoad } from './harness';

/**
 * `npm run load` — 1,000 made-up people call one route of the practice server (build guide §6.4).
 *
 *   --path <address>    the route to call (default: /me)
 *   --users <n>         how many people (default: 1000)
 *   --rounds <n>        how many times each of them calls (default: 3)
 *   --at-a-time <n>     how many calls are in the air at once (default: 100)
 *
 * Before: `npm run db:reset`, `npm run auth:keys`, and `npm run dev` in another window, with the bench
 * clock at the real time. After: `npm run db:reset` takes the made-up people of the run away again.
 */
function option(name: string, usual: string): string {
  const at = process.argv.indexOf(`--${name}`);
  return (at === -1 ? undefined : process.argv[at + 1]) ?? usual;
}

async function main(): Promise<void> {
  loadEnv();
  const config = loadConfig(process.env);
  if (config.nodeEnv === 'production') {
    throw new Error('The load harness is for a practice server. It never runs in production.');
  }
  const place = { orgId: CAMPUS.aMain.orgId, campusId: CAMPUS.aMain.id };
  const users = loadUsers(Number(option('users', '1000')));
  const key = createPrivateKey(readFileSync(path.join(ROOT, DEV_KEY_FILES.privateKey), 'utf8'));

  const admin = connectAsAdmin(loadDbLocalSettings(process.env));
  try {
    await giveLoadRoles(admin, place, users, 'records_owner');
  } finally {
    await admin.destroy();
  }
  const passes = mintPasses(key, place, users, {
    moduleId: config.auth.moduleId,
    now: new Date(),
  });
  const result = await runLoad({
    url: `http://localhost:${config.port}`,
    path: option('path', '/me'),
    passes,
    rounds: Number(option('rounds', '3')),
    atATime: Number(option('at-a-time', '100')),
  });

  console.log(
    `${result.users} made-up people, ${result.calls} calls of ${option('path', '/me')} in ${result.seconds} s: ` +
      `median ${result.medianMs.toFixed(1)} ms, 95th percentile ${result.p95Ms.toFixed(1)} ms, ` +
      `${result.failed} failed.`,
  );
  if (result.failed > 0) {
    console.log(
      "A failed call is not a measure. Is the server running in development, with this machine's keys, " +
        'and is the bench clock at the real time?',
    );
    process.exitCode = 1;
  }
  console.log('Run "npm run db:reset" to take the made-up people of this run away again.');
}

run(main);
