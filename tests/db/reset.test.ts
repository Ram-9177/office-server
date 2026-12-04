import type { Knex } from 'knex';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { inScope } from '../../src/db/scope';
import { CAMPUS, PERSON, ORG } from '../../src/db/seeds/people-and-structure';
import { MIGRATIONS } from '../../src/db/migrations';
import { emptyDatabase, migrateToLatest, resetDatabase } from '../../src/db/setup';
import { adminOfTestDb, appOfTestDb, rows, scopeOf, stateOf, superuserOfTestDb } from './support';

// `admin` resets and migrates, as the db: commands do. `root` is PostgreSQL's first login: only it can
// read every row at once, and put something in by hand, since row-level security.
let admin: Knex;
let app: Knex;
let root: Knex;
beforeAll(() => {
  admin = adminOfTestDb();
  app = appOfTestDb();
  root = superuserOfTestDb();
});
afterAll(async () => {
  // Whatever a test here did, the next test file starts from the clean state.
  await resetDatabase(admin);
  await Promise.all([admin.destroy(), app.destroy(), root.destroy()]);
});

describe('db:reset', () => {
  it('twice gives the same state: the same tables, the same rights, the same rows', async () => {
    await resetDatabase(admin);
    const first = await stateOf(root);
    await resetDatabase(admin);
    const second = await stateOf(root);

    expect(second).toEqual(first);
    // ...and that state is not an empty one.
    expect(first.tables.length).toBeGreaterThanOrEqual(5);
    expect(first.rows.shadow_users?.length).toBeGreaterThan(0);
    expect(first.migrations).toEqual(MIGRATIONS.map((migration) => migration.name));
  });

  it('removes whatever was put in by hand', async () => {
    await resetDatabase(admin);
    const clean = await stateOf(root);
    await root.raw('create table office.typed_by_hand (id uuid primary key)');
    await root.raw(
      `insert into office.shadow_users (id, org_id, campus_id, display_name)
       values (gen_random_uuid(), ?, ?, 'Typed in by hand')`,
      [ORG.a, CAMPUS.aMain.id],
    );
    await root.raw(`delete from office.shadow_users where display_name = 'Anand'`);

    await resetDatabase(admin);

    expect(await stateOf(root)).toEqual(clean);
  });

  it('leaves the API able to read straight afterwards', async () => {
    await resetDatabase(admin);

    const people = await inScope(app, scopeOf(PERSON.anand), (trx) =>
      rows<{ n: number }>(trx, 'select count(*)::int as n from office.shadow_users'),
    );

    expect(people).toEqual([{ n: 13 }]);
  });
});

describe('db:migrate', () => {
  it('from an empty database builds every table, and records each migration once', async () => {
    await emptyDatabase(admin);
    expect((await stateOf(root)).tables).toEqual([]);

    const applied = await migrateToLatest(admin);
    const state = await stateOf(root);

    expect(applied).toEqual(MIGRATIONS.map((migration) => migration.name));
    expect(state.migrations).toEqual(applied);
    expect(state.tables.map((table) => table.name)).toContain('shadow_users');
    expect(state.rows.shadow_users).toEqual([]);
  });

  it('a second time does nothing', async () => {
    const before = await stateOf(root);

    expect(await migrateToLatest(admin)).toEqual([]);
    expect(await stateOf(root)).toEqual(before);
  });
});
