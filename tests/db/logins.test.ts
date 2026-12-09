import type { Knex } from 'knex';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { inScope } from '../../src/db/scope';
import { PERSON } from '../../src/db/seeds/people-and-structure';
import { adminOfTestDb, appOfTestDb, forbidden, refusal, rows, scopeOf } from './support';

let admin: Knex;
let app: Knex;
beforeAll(() => {
  admin = adminOfTestDb();
  app = appOfTestDb();
});
afterAll(async () => {
  await admin.destroy();
  await app.destroy();
});

interface Login {
  rolname: string;
  rolcanlogin: boolean;
  rolsuper: boolean;
  rolbypassrls: boolean;
  rolcreatedb: boolean;
  rolcreaterole: boolean;
  rolreplication: boolean;
}
const COPIES = ['shadow_campuses', 'shadow_departments', 'shadow_users'];

describe('the two logins', () => {
  it('are ordinary logins: neither is a superuser, neither can bypass row-level security', async () => {
    const logins = await rows<Login>(
      admin,
      `select rolname, rolcanlogin, rolsuper, rolbypassrls, rolcreatedb, rolcreaterole, rolreplication
         from pg_roles where rolname in ('office_admin', 'office_app') order by rolname`,
    );

    expect(logins).toEqual(
      ['office_admin', 'office_app'].map((rolname) => ({
        rolname,
        rolcanlogin: true,
        rolsuper: false,
        rolbypassrls: false,
        rolcreatedb: false,
        rolcreaterole: false,
        rolreplication: false,
      })),
    );
  });

  it('each connects as itself', async () => {
    expect(await rows(admin, 'select current_user as who')).toEqual([{ who: 'office_admin' }]);
    expect(await rows(app, 'select current_user as who')).toEqual([{ who: 'office_app' }]);
  });

  it('both look for a table in office, and nowhere else', async () => {
    expect(await rows(admin, 'show search_path')).toEqual([{ search_path: 'office' }]);
    expect(await rows(app, 'show search_path')).toEqual([{ search_path: 'office' }]);
  });
});

describe('who may reach the database at all', () => {
  it('only the two logins: nobody else was given any right on it', async () => {
    const rights = await rows<{ grantee: string; privilege_type: string }>(
      admin,
      `select coalesce(r.rolname, 'everybody') as grantee, a.privilege_type
         from pg_database d, aclexplode(d.datacl) a left join pg_roles r on r.oid = a.grantee
        where d.datname = current_database() and coalesce(r.rolname, 'everybody') <> 'postgres'
        order by 1, 2`,
    );

    expect(rights).toEqual([
      { grantee: 'office_admin', privilege_type: 'CONNECT' },
      { grantee: 'office_admin', privilege_type: 'CREATE' },
      { grantee: 'office_app', privilege_type: 'CONNECT' },
    ]);
  });

  it('office_admin, who owns the tables, cannot put one in public either', async () => {
    expect(
      await forbidden(
        admin,
        'create table public.sneaked_in (id int)',
        'drop table public.sneaked_in',
      ),
    ).toMatch(/permission denied for schema public/);
  });
});

describe('office_app, the login the API uses, cannot change the shape of the database', () => {
  it('cannot create a table in office', async () => {
    expect(
      await forbidden(
        app,
        'create table office.sneaked_in (id int)',
        'drop table office.sneaked_in',
      ),
    ).toMatch(/permission denied for schema office/);
  });

  it('cannot create a table in public either', async () => {
    expect(
      await forbidden(
        app,
        'create table public.sneaked_in (id int)',
        'drop table public.sneaked_in',
      ),
    ).toMatch(/permission denied for schema public/);
  });

  it.each(COPIES)(
    'cannot add a column to %s, rename it, drop it or empty it in one go',
    async (table) => {
      expect(
        await refusal(() => app.raw(`alter table office.${table} add column sneaked_in int`)),
      ).toMatch(/must be owner/);
      expect(
        await refusal(() => app.raw(`alter table office.${table} rename to sneaked_in`)),
      ).toMatch(/must be owner/);
      expect(await refusal(() => app.raw(`drop table office.${table}`))).toMatch(/must be owner/);
      expect(await refusal(() => app.raw(`truncate office.${table} cascade`))).toMatch(
        /permission denied/,
      );
    },
  );

  it('cannot create a schema of its own, nor drop the office schema', async () => {
    expect(await forbidden(app, 'create schema sneaked_in', 'drop schema sneaked_in')).toMatch(
      /permission denied for database/,
    );
    expect(await refusal(() => app.raw('drop schema office cascade'))).toMatch(/must be owner/);
  });

  it('owns nothing', async () => {
    const owned = await rows<{ n: string }>(
      admin,
      `select count(*) as n from pg_class c join pg_roles r on r.oid = c.relowner where r.rolname = 'office_app'`,
    );

    expect(owned).toEqual([{ n: '0' }]);
  });
});

describe("the copies of structure are read-only; people are the admin's while the office stands alone", () => {
  it.each(COPIES)('office_app can read %s, inside the scope of a pass', async (table) => {
    const found = await inScope(app, scopeOf(PERSON.anand), (trx) =>
      rows<{ n: number }>(trx, `select count(*)::int as n from office.${table}`),
    );

    expect(found[0]?.n).toBeGreaterThan(0);
  });

  // People are the admin's (5 December); the office itself is made once by the first-visit setup (Batch 16).
  const READ_ONLY = COPIES.filter(
    (table) => table !== 'shadow_users' && table !== 'shadow_campuses',
  );

  it.each(READ_ONLY)('office_app cannot add, change or remove a row in %s', async (table) => {
    expect(
      await refusal(() => app.raw(`insert into office.${table} (id) values (gen_random_uuid())`)),
    ).toMatch(/permission denied for table/);
    expect(await refusal(() => app.raw(`update office.${table} set updated_at = now()`))).toMatch(
      /permission denied for table/,
    );
    expect(await refusal(() => app.raw(`delete from office.${table}`))).toMatch(
      /permission denied for table/,
    );
  });

  // While the office runs on its own, the admin adds people and keeps their details (5 December).
  // Nobody removes a person, and no other column of the copy can be changed.
  it('office_app may add a person and change name, email, department and leaving; never remove one', async () => {
    expect(await refusal(() => app.raw('delete from office.shadow_users'))).toMatch(
      /permission denied for table/,
    );
    expect(await refusal(() => app.raw('update office.shadow_users set campus_id = id'))).toMatch(
      /permission denied for table/,
    );
    expect(await refusal(() => app.raw('update office.shadow_users set org_id = id'))).toMatch(
      /permission denied for table/,
    );
  });

  // The first-visit setup makes the office and names it (Batch 16). Nobody removes an office, or moves it
  // to another organisation.
  it('office_app may add an office and change its name; never remove one or move it', async () => {
    expect(await refusal(() => app.raw('delete from office.shadow_campuses'))).toMatch(
      /permission denied for table/,
    );
    expect(await refusal(() => app.raw('update office.shadow_campuses set org_id = id'))).toMatch(
      /permission denied for table/,
    );
  });

  it('the rights say so too: SELECT on the copies, INSERT and named UPDATE on people and offices only', async () => {
    const rights = await rows<{ table_name: string; privilege_type: string }>(
      admin,
      `select table_name, privilege_type from information_schema.role_table_grants
        where table_schema = 'office' and grantee = 'office_app' and table_name like 'shadow\\_%'
        order by 1, 2`,
    );
    const columnsOf = (table: string) =>
      rows<{ column_name: string }>(
        admin,
        `select column_name from information_schema.column_privileges
          where table_schema = 'office' and grantee = 'office_app' and table_name = ?
            and privilege_type = 'UPDATE' order by 1`,
        [table],
      );
    const columns = await columnsOf('shadow_users');

    expect(rights).toEqual([
      { table_name: 'shadow_campuses', privilege_type: 'INSERT' },
      { table_name: 'shadow_campuses', privilege_type: 'SELECT' },
      ...READ_ONLY.map((table_name) => ({ table_name, privilege_type: 'SELECT' })),
      { table_name: 'shadow_users', privilege_type: 'INSERT' },
      { table_name: 'shadow_users', privilege_type: 'SELECT' },
    ]);
    expect(columns.map((row) => row.column_name)).toEqual([
      'department_id',
      'display_name',
      'email',
      'left_at',
      'mobile',
      'updated_at',
    ]);
    expect((await columnsOf('shadow_campuses')).map((row) => row.column_name)).toEqual([
      'name',
      'updated_at',
    ]);
  });
});
