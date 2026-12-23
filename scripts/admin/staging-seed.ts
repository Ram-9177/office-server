import { chmodSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { connectAsAdmin } from '../../src/db/knex';
import { loadConfig, loadDbAdminSettings } from '../../src/config';
import { setScope } from '../../src/db/scope';
import { SEEDED_ROLES } from '../../src/db/seeds/roles';
import { CAMPUS, PERSON } from '../../src/db/seeds/people-and-structure';
import { resetDatabase } from '../../src/db/setup';
import { hashPassword, temporaryPassword } from '../../src/signin/secrets';
import { fillYear } from '../load/year-data';
import { stagingLogin, useStagingNames } from './staging-names';
import { loadEnv, run } from '../db/lib/run';

/**
 * `npm run staging:seed -- --wipe-staging` (Batch 17, Sri, 5 Dec: "in staging, load the full seed data
 * first").
 *
 * Empties the STAGING database and fills it with the whole made-up office: its people, Businesses,
 * Matters and roles, a login for every made-up person who holds a role, and a year of made-up papers
 * and register lines. It runs only where the server's .env says `OFFICE_STAGE=staging` (written by
 * `deploy/first-install.sh staging`, never for live), and only with `--wipe-staging`.
 *
 * Each login gets a one-time password, printed here once; it must be changed at the first sign-in.
 * With `--logins-file <path>` (6 Dec, Sri: "load it from the code"; `deploy/update.sh staging` uses it)
 * the same list is also kept in that file, readable only by the server's own user and root, so the
 * made-up passwords can be read again on the server: `sudo cat <path>`. It is never in Git. What staging had (its connections, its own office) is gone: paste the connections
 * again. The made-up papers have no file in OneDrive: they are found and listed, not opened.
 */
async function main(): Promise<void> {
  loadEnv();
  if (process.env.OFFICE_STAGE !== 'staging') {
    throw new Error(
      'This empties a database. It runs only on staging, whose .env says OFFICE_STAGE=staging.',
    );
  }
  if (!process.argv.includes('--wipe-staging')) {
    throw new Error('Say it plainly: npm run staging:seed -- --wipe-staging');
  }
  const db = connectAsAdmin(loadDbAdminSettings(process.env));
  const papers = Number(process.argv[process.argv.indexOf('--papers') + 1]) || 20_000;
  try {
    await resetDatabase(db);
    // The made-up files of a staging that keeps them on its own disk go with its database: a paper's
    // file left behind would stand in the way of the same title filed again.
    const vault = loadConfig(process.env).vault;
    if (vault.kind === 'standin') {
      // Empty what is inside, keep the folder: the server writes into it at once, and its parent
      // may be root's, where the server's user cannot make it again (7 Dec, staging).
      mkdirSync(vault.dir, { recursive: true });
      for (const name of readdirSync(vault.dir))
        rmSync(path.join(vault.dir, name), { recursive: true, force: true });
    }
    const printed: string[] = [];
    await db.transaction(async (trx) => {
      await setScope(trx, {
        orgId: CAMPUS.aMain.orgId,
        campusId: CAMPUS.aMain.id,
        campusScope: 'SINGLE',
        allowedCampuses: [],
      });
      await trx
        .withSchema('office')
        .table('instance')
        .insert({
          id: 1,
          org_id: CAMPUS.aMain.orgId,
          campus_id: CAMPUS.aMain.id,
          office_name: 'Made-up Head Office (staging)',
        })
        .onConflict('id')
        .ignore();
      const people = Object.entries(PERSON).filter(
        ([, p]) =>
          p.campusId === CAMPUS.aMain.id && SEEDED_ROLES.some((role) => role.user_id === p.id),
      );
      // The office's own names on staging (21 Dec): Sriram the admin, KVK Rao the Chairman, Vinay...
      await useStagingNames(trx);
      const at = new Date();
      for (const [key, person] of people) {
        const password = temporaryPassword();
        await trx
          .withSchema('office')
          .table('logins')
          .insert({
            org_id: person.orgId,
            campus_id: person.campusId,
            user_id: person.id,
            login: stagingLogin(key),
            password_hash: await hashPassword(password),
            must_change: true,
            password_set_at: at,
            created_by: person.id,
          })
          .onConflict(['campus_id', 'login'])
          .ignore();
        const roles = SEEDED_ROLES.filter((role) => role.user_id === person.id)
          .map((role) => role.role.replace(/_/g, ' '))
          .filter((role, at, all) => all.indexOf(role) === at)
          .join(', ');
        printed.push(`  ${stagingLogin(key).padEnd(10)} ${password}   ${roles}`);
      }
      await fillYear(trx, papers);
    });
    const list =
      `Staging holds the whole made-up office and a year of papers (${papers}).\n` +
      'Logins (each password works once; it must be changed at first sign-in):\n' +
      'login      one-time password  roles\n' +
      printed.join('\n');
    console.log(list);
    const at = process.argv.indexOf('--logins-file');
    const file = at === -1 ? undefined : process.argv[at + 1];
    if (file !== undefined) {
      writeFileSync(file, `${list}\n`, { mode: 0o600 });
      chmodSync(file, 0o600);
      console.log(`The same list is kept in ${file}, readable only on the server.`);
    }
  } finally {
    await db.destroy();
  }
}

run(main);
