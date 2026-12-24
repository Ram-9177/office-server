import knex, { type Knex } from 'knex';
import type { DbLocalSettings } from '../../../src/config';
import { knexLog, LOGIN } from '../../../src/db/knex';
import type { Secret } from '../../../src/secret';

/**
 * What only PostgreSQL's own first login can do, on the practice database of a laptop or a test machine:
 * make the two office logins and the databases, and say what each login may do with a database.
 * Everything after that is done by `office_admin`, in migrations. Running this again changes nothing.
 */
export const SUPERUSER = 'postgres';

export function connectAsSuperuser(settings: DbLocalSettings, database = 'postgres'): Knex {
  return knex({
    client: 'pg',
    log: knexLog,
    connection: {
      host: settings.host,
      port: settings.port,
      database,
      user: SUPERUSER,
      password: settings.superuserPassword.reveal(),
      application_name: 'office-db-up',
    },
    pool: { min: 0, max: 1 },
  });
}

async function exists(root: Knex, text: string, value: string): Promise<boolean> {
  const found = await root.raw<{ rows: unknown[] }>(text, [value]);
  return found.rows.length > 0;
}

/**
 * Makes a login if it is missing. Then says, every time, what it must never be (a superuser, able to
 * bypass row-level security, able to make databases or logins) and sets its password.
 *
 * The password travels as a value and never inside the text of a statement, so it cannot turn up in an
 * error message or in a log of statements.
 */
async function makeLogin(root: Knex, login: string, password: Secret): Promise<void> {
  if (!(await exists(root, 'select 1 from pg_roles where rolname = ?', login))) {
    await root.raw('create role ?? login', [login]);
  }
  await root.transaction(async (trx) => {
    await trx.raw(
      `select set_config('office.login', ?, true), set_config('office.password', ?, true)`,
      [login, password.reveal()],
    );
    await trx.raw(`
      do $$
      begin
        execute format(
          'alter role %I with login nosuperuser nocreatedb nocreaterole nobypassrls noreplication password %L',
          current_setting('office.login'),
          current_setting('office.password')
        );
      end
      $$`);
  });
}

/**
 * Makes a database if it is missing and sets who may do what with it:
 * nobody may connect but the two logins, and only the admin login may make a schema in it.
 *
 * Nothing is said here about `public`: PostgreSQL 16 lets only a database's owner make anything there,
 * and neither office login owns the database. `db:up` refuses any other version, and a test tries it.
 */
export async function prepareDatabase(root: Knex, name: string): Promise<void> {
  if (!(await exists(root, 'select 1 from pg_database where datname = ?', name))) {
    await root.raw('create database ??', [name]);
  }
  await root.raw('revoke all on database ?? from public', [name]);
  await root.raw('grant connect, create on database ?? to ??', [name, LOGIN.admin]);
  await root.raw('grant connect on database ?? to ??', [name, LOGIN.app]);
}

/**
 * The one setting of PostgreSQL itself that search needs (Batch 37). Row-level security lets an index
 * answer only questions asked with "leak-proof" functions, and PostgreSQL does not mark the word match
 * (`tsvector @@ tsquery`) as one. Without it every search reads every paper's words: 5 seconds and more
 * at 80,000 papers, against under 0.1 with it. The match returns only true or false and never fails on
 * what a row holds, so it reveals nothing a row-level policy hides. It needs the database's superuser,
 * once per database: here for the practice and test databases, `deploy/update.sh` on the server.
 */
export const LEAKPROOF_WORD_MATCH =
  'alter function pg_catalog.ts_match_vq(tsvector, tsquery) leakproof';

export async function letSearchUseItsIndex(settings: DbLocalSettings, name: string): Promise<void> {
  const inThatDatabase = connectAsSuperuser(settings, name);
  try {
    await inThatDatabase.raw(LEAKPROOF_WORD_MATCH);
  } finally {
    await inThatDatabase.destroy();
  }
}

/** The whole first set-up of the practice database: both logins, then the practice and the test database. */
export async function bootstrap(settings: DbLocalSettings): Promise<void> {
  const root = connectAsSuperuser(settings);
  try {
    await makeLogin(root, LOGIN.admin, settings.adminPassword);
    await makeLogin(root, LOGIN.app, settings.appPassword);
    for (const name of [settings.name, settings.testName]) {
      await prepareDatabase(root, name);
      await letSearchUseItsIndex(settings, name);
    }
  } finally {
    await root.destroy();
  }
}
