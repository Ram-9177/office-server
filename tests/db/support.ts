import type { Knex } from 'knex';
import { loadDbLocalSettings, type DbLocalSettings } from '../../src/config';
import { connectAsSuperuser } from '../../scripts/db/lib/bootstrap';
import { connectAsAdmin, connectAsApp, SCHEMA } from '../../src/db/knex';
import type { Scope } from '../../src/db/scope';

/** The settings of the test database on this machine. */
export function testSettings(): DbLocalSettings {
  return loadDbLocalSettings(process.env);
}

/** A connection to the test database as `office_admin`, the login that owns the tables. */
export function adminOfTestDb(): Knex {
  const settings = testSettings();
  return connectAsAdmin({ ...settings, name: settings.testName });
}

/** A connection to the test database as `office_app`, the login the API uses. */
export function appOfTestDb(): Knex {
  const settings = testSettings();
  return connectAsApp({ ...settings, name: settings.testName });
}

/** Runs one statement and gives its rows, typed. */
export async function rows<T>(
  db: Knex,
  text: string,
  bindings: readonly Knex.RawBinding[] = [],
): Promise<T[]> {
  const result = await db.raw<{ rows: T[] }>(text, bindings);
  return result.rows;
}

/** Everything a reset must bring back the same: the tables, who may do what, and every row. */
export interface DatabaseState {
  tables: { name: string; owner: string }[];
  columns: {
    table_name: string;
    column_name: string;
    data_type: string;
    is_nullable: string;
    column_default: string | null;
  }[];
  constraints: { table_name: string; name: string; definition: string }[];
  indexes: { tablename: string; indexname: string; indexdef: string }[];
  rights: { table_name: string; grantee: string; privilege_type: string }[];
  schemaRights: { login: string; may_use: boolean; may_create: boolean }[];
  protection: { name: string; on: boolean; forced: boolean }[];
  policies: {
    tablename: string;
    policyname: string;
    cmd: string;
    roles: string;
    qual: string | null;
    with_check: string | null;
  }[];
  functions: { name: string; definition: string }[];
  migrations: string[];
  rows: Record<string, unknown[]>;
}

const BOOKKEEPING = ['knex_migrations', 'knex_migrations_lock'];

/**
 * Reads the whole state of the `office` schema. Give it the connection of PostgreSQL's first login
 * (`superuserOfTestDb`): since row-level security, no office login can see every row.
 */
export async function stateOf(admin: Knex): Promise<DatabaseState> {
  const tables = await rows<{ name: string; owner: string }>(
    admin,
    `select c.relname as name, r.rolname as owner
       from pg_class c
       join pg_namespace n on n.oid = c.relnamespace
       join pg_roles r on r.oid = c.relowner
      where n.nspname = ? and c.relkind in ('r', 'p')
      order by c.relname`,
    [SCHEMA],
  );
  const state: DatabaseState = {
    tables,
    columns: await rows(
      admin,
      `select table_name, column_name, data_type, is_nullable, column_default
         from information_schema.columns where table_schema = ?
        order by table_name, ordinal_position`,
      [SCHEMA],
    ),
    constraints: await rows(
      admin,
      `select conrelid::regclass::text as table_name, conname as name, pg_get_constraintdef(oid) as definition
         from pg_constraint where connamespace = ?::regnamespace
        order by 1, 2`,
      [SCHEMA],
    ),
    indexes: await rows(
      admin,
      `select tablename, indexname, indexdef from pg_indexes where schemaname = ? order by 1, 2`,
      [SCHEMA],
    ),
    rights: await rows(
      admin,
      `select table_name, grantee, privilege_type
         from information_schema.role_table_grants where table_schema = ?
        order by 1, 2, 3`,
      [SCHEMA],
    ),
    schemaRights: await rows(
      admin,
      `select login, has_schema_privilege(login, ?, 'USAGE') as may_use, has_schema_privilege(login, ?, 'CREATE') as may_create
         from unnest(array['office_app', 'office_admin']) as login order by login`,
      [SCHEMA, SCHEMA],
    ),
    protection: await rows(
      admin,
      `select c.relname as name, c.relrowsecurity as on, c.relforcerowsecurity as forced
         from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = ? and c.relkind = 'r' order by 1`,
      [SCHEMA],
    ),
    policies: await rows(
      admin,
      `select tablename, policyname, cmd, roles::text, qual, with_check
         from pg_policies where schemaname = ? order by 1, 2`,
      [SCHEMA],
    ),
    functions: await rows(
      admin,
      `select p.proname as name, pg_get_functiondef(p.oid) as definition
         from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = ? order by 1`,
      [SCHEMA],
    ),
    migrations: tables.some((table) => table.name === 'knex_migrations')
      ? (
          await rows<{ name: string }>(admin, `select name from ??.knex_migrations order by id`, [
            SCHEMA,
          ])
        ).map((row) => row.name)
      : [],
    rows: {},
  };
  for (const table of tables.filter((each) => !BOOKKEEPING.includes(each.name))) {
    state.rows[table.name] = await rows(admin, `select * from ??.?? order by id`, [
      SCHEMA,
      table.name,
    ]);
  }
  return state;
}

/** The error a statement ends in, as text. Empty when it worked. */
export async function refusal(act: () => PromiseLike<unknown>): Promise<string> {
  try {
    await act();
    return '';
  } catch (err) {
    return err instanceof Error ? err.message : String(err);
  }
}

/**
 * Tries something that must be refused, and gives the refusal as text.
 * If the database took it after all, `undo` puts things back, so a broken guard fails this run
 * and leaves nothing behind for the next one.
 */
export async function forbidden(db: Knex, statement: string, undo: string): Promise<string> {
  const message = await refusal(() => db.raw(statement));
  if (message === '') {
    await refusal(() => db.raw(undo));
  }
  return message;
}

/**
 * A connection to the test database as PostgreSQL's own first login.
 * Row-level security does not apply to it, so a test can see "everything" with it.
 * Only a practice machine has this login; the API and the migrations never use it.
 */
export function superuserOfTestDb(): Knex {
  const settings = testSettings();
  return connectAsSuperuser(settings, settings.testName);
}

/** The scope a pass of this person would carry. */
export function scopeOf(
  person: { orgId: string; campusId: string },
  campusScope: Scope['campusScope'] = 'SINGLE',
  allowedCampuses: string[] = [],
): Scope {
  return { orgId: person.orgId, campusId: person.campusId, campusScope, allowedCampuses };
}

/**
 * A small business table for the tests to write to, made and protected the way every migration will
 * make and protect one: `org_id`, `campus_id`, a UUID key, the two times, and `office.protect_table`.
 * The app login may read and write its rows. A reset removes it.
 */
export async function makeNotesTable(admin: Knex): Promise<void> {
  await admin.raw(`
    create table if not exists office.test_notes (
      id uuid primary key default gen_random_uuid(),
      org_id uuid not null,
      campus_id uuid not null,
      note text not null,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now()
    )`);
  await admin.raw(`select office.protect_table('office.test_notes')`).catch((err: unknown) => {
    // Made already by an earlier test file in this run: the policy is there.
    if (!String(err).includes('already exists')) throw err;
  });
  await admin.raw('grant select, insert, update, delete on office.test_notes to office_app');
}
