import { createPrivateKey } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { DEV_KEY_FILES, mintPass } from '../../src/auth';
import { loadConfig } from '../../src/config';
import { CAMPUS, PERSON } from '../../src/db/seeds/people-and-structure';
import { loadEnv, ROOT, run } from '../db/lib/run';

/**
 * `npm run auth:mint -- --person anand` — prints a sign-in pass for a made-up person, for trying the API by hand.
 *
 *   --person <name>     one of the seeded people (default: anand)
 *   --scope <scope>     SINGLE (default), PARTIAL or ALL
 *   --minutes <n>       how long the pass lasts (default: 15)
 *
 * Only the pass is printed, so it can be used straight away:
 *   curl -H "Authorization: Bearer $(npm run -s auth:mint -- --person babu)" http://localhost:3000/...
 */
function option(name: string): string | undefined {
  const at = process.argv.indexOf(`--${name}`);
  return at === -1 ? undefined : process.argv[at + 1];
}

// eslint-disable-next-line @typescript-eslint/require-await
async function main(): Promise<void> {
  loadEnv();
  const config = loadConfig(process.env);
  if (config.nodeEnv === 'production') {
    throw new Error(
      'auth:mint makes practice passes. In production only the platform signs a pass.',
    );
  }

  const people = Object.keys(PERSON) as (keyof typeof PERSON)[];
  const who = (option('person') ?? 'anand') as keyof typeof PERSON;
  if (!people.includes(who)) {
    throw new Error(
      `There is no made-up person called "${String(who)}". Choose one of: ${people.join(', ')}.`,
    );
  }
  const scope = (option('scope') ?? 'SINGLE').toUpperCase();
  if (scope !== 'SINGLE' && scope !== 'PARTIAL' && scope !== 'ALL') {
    throw new Error('--scope must be SINGLE, PARTIAL or ALL.');
  }
  const minutes = Number(option('minutes') ?? '15');
  if (!Number.isInteger(minutes) || minutes < 1 || minutes > 24 * 60) {
    throw new Error('--minutes must be a whole number from 1 to 1440.');
  }

  let privateKey;
  try {
    privateKey = createPrivateKey(readFileSync(path.join(ROOT, DEV_KEY_FILES.privateKey), 'utf8'));
  } catch {
    throw new Error(`This machine has no key pair yet. Make one with: npm run auth:keys`);
  }

  const person = PERSON[who];
  // A PARTIAL pass names every campus of the person's own organisation.
  const sameOrganisation = Object.values(CAMPUS)
    .filter((campus) => campus.orgId === person.orgId)
    .map((campus) => campus.id);
  process.stdout.write(
    `${mintPass(
      privateKey,
      {
        userId: person.id,
        orgId: person.orgId,
        campusId: person.campusId,
        campusScope: scope,
        allowedCampuses: sameOrganisation,
      },
      { moduleId: config.auth.moduleId, now: new Date(), minutes },
    )}\n`,
  );
}

run(main);
