import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { loadDbLocalSettings, type DbLocalSettings } from '../../src/config';
import { LOGIN } from '../../src/db/knex';
import { bootstrap, connectAsSuperuser } from './lib/bootstrap';
import { fillEnvFile, generatePassword } from './lib/env-file';
import {
  hasDocker,
  machineCluster,
  type Outcome,
  portOpen,
  setMachineSuperuserPassword,
  startDocker,
  startMachinePostgres,
  waitForPort,
} from './lib/machine';
import { codeOf, explain, loadEnv, ROOT, run } from './lib/run';
import { planStart } from './lib/start-plan';

/**
 * `npm run db:up` — starts the practice database and makes it ready. Safe to run again at any time.
 *
 * 1. Writes `.env` if it is missing, with a new password for each login (this machine only, never in Git).
 * 2. Starts PostgreSQL 16: Docker first, as Nihal's build guide says. Where Docker cannot start or cannot
 *    download its image (a cloud session), the machine's own PostgreSQL 16 (question 15 in docs/README.md).
 * 3. Makes the two logins and the two databases, and says what each login may do.
 *
 * After it, everything is the same whichever way the database was started.
 */

/** Makes sure `.env` has a password for every login. Says which names it wrote, never a value. */
function writeEnvFile(): void {
  const file = path.join(ROOT, '.env');
  const before = existsSync(file) ? readFileSync(file, 'utf8') : undefined;
  const filled = fillEnvFile(before, generatePassword);
  if (filled.text === before) return;
  writeFileSync(file, filled.text, { mode: 0o600 });
  // Only the person who owns the file may read it.
  chmodSync(file, 0o600);
  console.log(
    before === undefined
      ? 'Wrote .env for this machine, with a new password for each login.'
      : `Added to .env: ${filled.added.join(', ')}.`,
  );
}

/** Starts a database if none answers. Gives back how it was started, in words for the screen. */
async function start(settings: DbLocalSettings): Promise<string> {
  const cluster = machineCluster();
  const usable = cluster !== undefined && cluster.port === settings.port ? cluster : undefined;
  const plan = planStart({
    portOpen: await portOpen(settings.host, settings.port),
    hasDocker: hasDocker(),
    hasMachinePostgres: usable !== undefined,
  });
  if (plan.problem !== undefined) throw new Error(plan.problem);
  if (plan.tries.length === 0) return 'it was already running';

  const failed: string[] = [];
  for (const way of plan.tries) {
    let outcome: Outcome;
    if (way === 'docker') {
      outcome = startDocker();
    } else if (usable !== undefined) {
      outcome = startMachinePostgres(usable);
    } else {
      continue;
    }
    if (outcome.ok && (await waitForPort(settings.host, settings.port, 60))) {
      if (way === 'docker') return 'Docker';
      return failed.length === 0
        ? "this machine's own PostgreSQL"
        : `this machine's own PostgreSQL, because ${failed.join('; ')}`;
    }
    const why = outcome.ok ? 'it did not answer within a minute' : outcome.why;
    failed.push(
      way === 'docker'
        ? `Docker could not start it (${why})`
        : `this machine's own PostgreSQL could not start (${why})`,
    );
  }
  throw new Error(
    ['No database could be started.', ...failed.map((line) => `  - ${line}`)].join('\n'),
  );
}

/** Can PostgreSQL's first login get in with the password of `.env`? */
async function firstLoginWorks(
  settings: DbLocalSettings,
): Promise<{ ok: true; version: string } | { ok: false; err: unknown }> {
  const root = connectAsSuperuser(settings);
  try {
    const found = await root.raw<{ rows: { version: string }[] }>(
      `select current_setting('server_version') as version`,
    );
    return { ok: true, version: found.rows[0]?.version ?? '' };
  } catch (err) {
    return { ok: false, err };
  } finally {
    await root.destroy();
  }
}

async function main(): Promise<void> {
  if ((process.env.NODE_ENV ?? '').trim() === 'production') {
    throw new Error('db:up starts a practice database. It never runs in production.');
  }
  writeEnvFile();
  loadEnv();
  const settings = loadDbLocalSettings(process.env);

  const startedWith = await start(settings);

  let login = await firstLoginWorks(settings);
  const own = machineCluster();
  if (
    !login.ok &&
    codeOf(login.err) === '28P01' &&
    own?.running === true &&
    own.port === settings.port
  ) {
    // It is the machine's own PostgreSQL that answers, and it does not know the password of .env yet: give it.
    const set = setMachineSuperuserPassword(settings.superuserPassword);
    if (!set.ok) throw new Error(`The practice database could not be made ready: ${set.why}.`);
    login = await firstLoginWorks(settings);
  }
  if (!login.ok) {
    if (codeOf(login.err) === '28P01') {
      throw new Error(
        [
          `A database answers at ${settings.host}:${settings.port}, but it does not accept the password in .env.`,
          '  - If it is Docker\'s database from an earlier .env: "npm run db:down -- --wipe" throws its data away, then "npm run db:up" starts clean.',
          '  - If it is another PostgreSQL on this machine: stop it, or set DB_PORT in .env to a free port (for example 5433).',
        ].join('\n'),
      );
    }
    throw new Error(explain(login.err, settings));
  }
  if (!login.version.startsWith('16.')) {
    throw new Error(
      `The database at ${settings.host}:${settings.port} is PostgreSQL ${login.version}. Office is built on PostgreSQL 16.`,
    );
  }

  await bootstrap(settings);

  console.log(
    [
      'The practice database is ready.',
      `  PostgreSQL ${login.version} at ${settings.host}:${settings.port} — ${startedWith}`,
      `  Logins:    ${LOGIN.admin} (owns the tables, runs the migrations) · ${LOGIN.app} (the API: rows only)`,
      `  Databases: ${settings.name} (practice) · ${settings.testName} (the tests wipe it at every run)`,
      'Next: "npm run db:reset" makes the tables and loads the made-up data. Then "npm run dev".',
    ].join('\n'),
  );
}

run(main);
