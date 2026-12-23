import { createPrivateKey } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { loadConfig, loadDbLocalSettings } from '../../src/config';
import { connectAsAdmin } from '../../src/db/knex';
import { CAMPUS } from '../../src/db/seeds/people-and-structure';
import { DEV_KEY_FILES } from '../../src/auth';
import { ROOT, loadEnv, run } from '../db/lib/run';
import { giveLoadRoles, loadUsers, mintPasses, percentile } from './harness';

/**
 * `npm run load:search` — times the searches people really type (Batch 37, Sri: "within 15 seconds the
 * related stuff should come"), one after another, as one made-up person of the office, on whatever the
 * practice database holds (`npm run load:real` first). Each search is asked twice: the first time is
 * cold, the second is how it feels after a minute of use. The slowest is the number that counts.
 */
const ALL = [
  'hostel', // in every paper: the hardest there is
  'collector',
  'pension gratuity',
  'reply to the collector on hostel land',
  'aicte affiliation renewal',
  'bank loan moratorium',
  'chebrolu land survey',
  'scholarship examination result',
  'court case petition affidavit',
  'karitelma', // a rare made-up word
  'mardupa sonvelo', // two rare words
  'lease agreement tenali',
  'salary approval',
  'gst invoice payment',
  'minutes of the board meeting',
  'electricity water property tax',
  'naac',
  'vice chancellor appointment',
  'hostel mess canteen budget audit',
  'zzqxw nothing like this', // finds nothing
];

const only = process.argv.indexOf('--q');
const SEARCHES = only === -1 ? ALL : [process.argv[only + 1] ?? 'hostel'];

async function main(): Promise<void> {
  loadEnv();
  const config = loadConfig(process.env);
  if (config.nodeEnv === 'production') throw new Error('Only for a practice server.');
  const place = { orgId: CAMPUS.aMain.orgId, campusId: CAMPUS.aMain.id };
  const users = loadUsers(1);
  const key = createPrivateKey(readFileSync(path.join(ROOT, DEV_KEY_FILES.privateKey), 'utf8'));
  const admin = connectAsAdmin(loadDbLocalSettings(process.env));
  try {
    await giveLoadRoles(admin, place, users, 'records_owner');
  } finally {
    await admin.destroy();
  }
  const [pass] = mintPasses(key, place, users, { moduleId: config.auth.moduleId, now: new Date() });
  const exact = process.argv.includes('--exact');
  const times: number[] = [];
  for (const round of process.argv.includes('--once') ? ['cold'] : ['cold', 'warm']) {
    for (const q of SEARCHES) {
      const started = performance.now();
      const res = await fetch(
        `http://localhost:${config.port}/search?q=${encodeURIComponent(q)}${exact ? '&exact=true' : ''}`,
        { headers: { authorization: `Bearer ${pass}` } },
      );
      const body = (await res.json()) as { total?: number };
      const ms = performance.now() - started;
      times.push(ms);
      console.log(
        `${round}  ${(ms / 1000).toFixed(2).padStart(6)} s  ${String(res.status)}  ${String(body.total ?? '-').padStart(6)} found  ${q}`,
      );
    }
  }
  console.log(
    `Median ${(percentile(times, 0.5) / 1000).toFixed(2)} s, slowest ${(Math.max(...times) / 1000).toFixed(2)} s.`,
  );
}

run(main);
