import { randomBytes } from 'node:crypto';
import type { Knex } from 'knex';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectAsSuperuser, prepareDatabase } from '../../scripts/db/lib/bootstrap';
import { connectAsAdmin, connectAsApp } from '../../src/db/knex';
import { MIGRATIONS, migrationSource } from '../../src/db/migrations';
import { inScope } from '../../src/db/scope';
import { PERSON } from '../../src/db/seeds/people-and-structure';
import { MIGRATIONS_TABLE, migrateToLatest, seedDatabase } from '../../src/db/setup';
import { refusal, rows, scopeOf, stateOf, testSettings } from './support';

// A database made here, the way `db:up` makes one, and thrown away at the end.
const settings = testSettings();
const name = `${settings.testName.replace(/_test$/, '')}_new_${randomBytes(4).toString('hex')}_test`;
let root: Knex;
let inside: Knex;
let admin: Knex;
let app: Knex;

beforeAll(async () => {
  root = connectAsSuperuser(settings);
  await prepareDatabase(root, name);
  // PostgreSQL's first login, inside the new database: only it can read every row at once.
  inside = connectAsSuperuser(settings, name);
  admin = connectAsAdmin({ ...settings, name });
  app = connectAsApp({ ...settings, name });
});
afterAll(async () => {
  await Promise.all([admin.destroy(), app.destroy(), inside.destroy()]);
  await root.raw('drop database if exists ?? with (force)', [name]);
  await root.destroy();
});

describe('a brand-new database, made the way db:up makes one', () => {
  it('lets in only the two logins: nobody else has any right on it', async () => {
    const rights = await rows<{ grantee: string; privilege_type: string }>(
      root,
      `select coalesce(r.rolname, 'everybody') as grantee, a.privilege_type
         from pg_database d, aclexplode(d.datacl) a left join pg_roles r on r.oid = a.grantee
        where d.datname = ? and coalesce(r.rolname, 'everybody') <> 'postgres'
        order by 1, 2`,
      [name],
    );

    expect(rights).toEqual([
      { grantee: 'office_admin', privilege_type: 'CONNECT' },
      { grantee: 'office_admin', privilege_type: 'CREATE' },
      { grantee: 'office_app', privilege_type: 'CONNECT' },
    ]);
  });

  it('is empty: no office schema yet, so the API login finds nothing', async () => {
    expect(await refusal(() => app.raw('select count(*) from office.shadow_users'))).toMatch(
      /does not exist/,
    );
  });

  it('takes every migration from zero and the made-up data, and nothing lands outside office', async () => {
    const ran = await migrateToLatest(admin);
    await seedDatabase(admin);
    const outside = await rows(
      admin,
      `select n.nspname, c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname <> 'information_schema' and n.nspname !~ '^pg_' and n.nspname <> 'office'`,
    );
    const state = await stateOf(inside);

    expect(ran).toEqual(MIGRATIONS.map((migration) => migration.name));
    expect(outside).toEqual([]);
    expect(state.rows.shadow_users?.length).toBe(16);
  });

  it('then the API login can read the copies there too, inside a scope', async () => {
    const people = await inScope(app, scopeOf(PERSON.anand, 'ALL'), (trx) =>
      rows<{ n: number }>(trx, 'select count(*)::int as n from office.shadow_users'),
    );

    expect(people).toEqual([{ n: 14 }]);
  });

  it('every migration has a way back that works: undone, last first, nothing of ours is left; done again, the same state', async () => {
    const before = await stateOf(inside);

    // Nobody undoes a migration that has run for real: a fix is a new migration. But Knex asks every
    // migration for a way back, and a way back that is never tried is a way back that does not work.
    await admin.migrate.rollback({ migrationSource, ...MIGRATIONS_TABLE }, true);
    const left = await rows<{ kind: string; name: string }>(
      inside,
      `select 'table' as kind, c.relname::text as name from pg_class c
        where c.relnamespace = 'office'::regnamespace and c.relkind <> 'i' and c.relname not like 'knex\\_%'
       union all
       select 'function', p.proname::text from pg_proc p where p.pronamespace = 'office'::regnamespace
       union all
       select 'type', t.typname::text from pg_type t
        where t.typnamespace = 'office'::regnamespace and t.typname not like '%knex\\_%'
       order by 1, 2`,
    );
    const mayUse = await rows<{ may: boolean }>(
      inside,
      `select has_schema_privilege('office_app', 'office', 'usage') as may`,
    );

    expect(left).toEqual([]);
    expect(mayUse).toEqual([{ may: false }]);

    await migrateToLatest(admin);
    await seedDatabase(admin);

    expect(await stateOf(inside)).toEqual(before);
  });
});
