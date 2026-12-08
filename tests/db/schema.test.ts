import type { Knex } from 'knex';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CAMPUS, DEPARTMENT, ORG } from '../../src/db/seeds/people-and-structure';
import { adminOfTestDb, refusal, rows, superuserOfTestDb } from './support';

// `root` is PostgreSQL's first login. Row-level security does not hold it back, so with it a test reaches
// the other guards of a table: its keys and its checks.
let admin: Knex;
let root: Knex;
beforeAll(() => {
  admin = adminOfTestDb();
  root = superuserOfTestDb();
});
afterAll(async () => {
  await admin.destroy();
  await root.destroy();
});

const COPIES = ['shadow_campuses', 'shadow_departments', 'shadow_users'];

interface Relation {
  schema: string;
  name: string;
  kind: string;
  owner: string;
}
/** Every table, view, sequence and index that is not PostgreSQL's own. */
function relations(): Promise<Relation[]> {
  return rows<Relation>(
    admin,
    `select n.nspname as schema, c.relname as name, c.relkind::text as kind, r.rolname as owner
       from pg_class c
       join pg_namespace n on n.oid = c.relnamespace
       join pg_roles r on r.oid = c.relowner
      where n.nspname <> 'information_schema' and n.nspname !~ '^pg_'
      order by 1, 2`,
  );
}

describe('where things live', () => {
  it('everything is in office, and public holds nothing', async () => {
    const all = await relations();

    expect(all.length).toBeGreaterThan(0);
    expect([...new Set(all.map((relation) => relation.schema))]).toEqual(['office']);
  });

  it('there is one schema of ours, office, beside the empty public', async () => {
    const schemas = await rows<{ name: string; owner: string }>(
      admin,
      `select n.nspname as name, r.rolname as owner
         from pg_namespace n join pg_roles r on r.oid = n.nspowner
        where n.nspname <> 'information_schema' and n.nspname !~ '^pg_'
        order by 1`,
    );

    expect(schemas).toEqual([
      { name: 'office', owner: 'office_admin' },
      { name: 'public', owner: 'pg_database_owner' },
    ]);
  });

  it("the three copies, Office's own tables and Knex's two are there, and nothing else", async () => {
    const tables = (await relations())
      .filter((relation) => relation.kind === 'r')
      .map((relation) => relation.name);

    expect(tables.sort()).toEqual(
      [
        'knex_migrations',
        'knex_migrations_lock',
        ...COPIES,
        'user_roles',
        'history',
        'setting_values',
        'inbox',
        'outbox',
        'door_log',
        'businesses',
        'matters',
        'arrivals',
        'documents',
        'versions',
        'sync_state',
        'revisions',
        'outward_copies',
        'register_counters',
        'register_entries',
        'document_texts',
        'logins',
        'sign_ins',
        'prints',
        'print_scans',
        'edit_sessions',
        'mailboxes',
        'mail_messages',
        'mail_notices',
        'ai_apps',
        'ai_connections',
        'ai_calls',
        'ai_cache',
        // Set up and connect from the app (Batch 16).
        'instance',
        'connections',
        // The words and summary of each version (Batch 17).
        'version_texts',
        // The office's letterheads (Batch 17).
        'letterheads',
        // The note a person leaves when they finish editing (Batch 17).
        'edit_notes',
        // Every mail sent or tried for a paper (Batch 17).
        'mail_sends',
        // More Microsoft accounts under the office's umbrella, for mail (Batch 18).
        'mail_accounts',
        // What each person last read, and voice notes (Batch 19).
        'paper_views',
        'voice_clips',
        'voice_notes',
        // Each time a person used the AI, for the budget (Batch 21).
        'ai_uses',
        // The fingerprints of mailed "choose a new password" links (8 Dec).
        'password_resets',
      ].sort(),
    );
  });

  it('office_admin owns every one of them', async () => {
    const owners = new Set((await relations()).map((relation) => relation.owner));

    expect([...owners]).toEqual(['office_admin']);
  });

  it('no function, type or extension was left in public', async () => {
    const leftovers = await rows(
      admin,
      `select p.proname as name from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public'
       union all
       select t.typname from pg_type t join pg_namespace n on n.oid = t.typnamespace where n.nspname = 'public'`,
    );

    expect(leftovers).toEqual([]);
  });
});

interface Column {
  column_name: string;
  data_type: string;
  is_nullable: string;
}
async function columnsOf(table: string): Promise<Record<string, Column>> {
  const columns = await rows<Column>(
    admin,
    `select column_name, data_type, is_nullable from information_schema.columns
      where table_schema = 'office' and table_name = ?`,
    [table],
  );
  return Object.fromEntries(columns.map((column) => [column.column_name, column]));
}

describe('the copy tables', () => {
  it.each(COPIES)(
    '%s has a UUID key, its organisation, and when it was made and changed',
    async (table) => {
      const columns = await columnsOf(table);
      const key = await rows<{ column_name: string }>(
        admin,
        `select a.attname as column_name
         from pg_index i join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any(i.indkey)
        where i.indrelid = ('office.' || ?)::regclass and i.indisprimary`,
        [table],
      );

      expect(key).toEqual([{ column_name: 'id' }]);
      expect(columns.id).toMatchObject({ data_type: 'uuid', is_nullable: 'NO' });
      expect(columns.org_id).toMatchObject({ data_type: 'uuid', is_nullable: 'NO' });
      expect(columns.created_at).toMatchObject({
        data_type: 'timestamp with time zone',
        is_nullable: 'NO',
      });
      expect(columns.updated_at).toMatchObject({
        data_type: 'timestamp with time zone',
        is_nullable: 'NO',
      });
    },
  );

  it.each(['shadow_departments', 'shadow_users'])(
    '%s says which campus each row belongs to',
    async (table) => {
      expect((await columnsOf(table)).campus_id).toMatchObject({
        data_type: 'uuid',
        is_nullable: 'NO',
      });
    },
  );

  it('refuses a person whose campus belongs to another organisation', async () => {
    const message = await refusal(() =>
      root.transaction(async (trx) => {
        await trx.raw(
          `insert into office.shadow_users (id, org_id, campus_id, display_name)
           values (gen_random_uuid(), ?, ?, 'In the wrong organisation')`,
          [ORG.b, CAMPUS.aMain.id],
        );
        throw new Error('the database took the row');
      }),
    );

    expect(message).toMatch(/violates foreign key constraint/);
  });

  it('refuses a person whose department belongs to another organisation', async () => {
    const message = await refusal(() =>
      root.transaction(async (trx) => {
        await trx.raw(
          `insert into office.shadow_users (id, org_id, campus_id, department_id, display_name)
           values (gen_random_uuid(), ?, ?, ?, 'With a department of the other organisation')`,
          [ORG.a, CAMPUS.aMain.id, DEPARTMENT.northOffice.id],
        );
        throw new Error('the database took the row');
      }),
    );

    expect(message).toMatch(/violates foreign key constraint/);
  });

  it('refuses a department whose campus belongs to another organisation', async () => {
    const message = await refusal(() =>
      root.transaction(async (trx) => {
        await trx.raw(
          `insert into office.shadow_departments (id, org_id, campus_id, name)
           values (gen_random_uuid(), ?, ?, 'In the wrong organisation')`,
          [ORG.b, CAMPUS.aMain.id],
        );
        throw new Error('the database took the row');
      }),
    );

    expect(message).toMatch(/violates foreign key constraint/);
  });

  it('refuses a person with no name, and two campuses of one organisation with the same name', async () => {
    const noName = await refusal(() =>
      root.transaction(async (trx) => {
        await trx.raw(
          `insert into office.shadow_users (id, org_id, campus_id, display_name) values (gen_random_uuid(), ?, ?, '  ')`,
          [ORG.a, CAMPUS.aMain.id],
        );
        throw new Error('the database took the row');
      }),
    );
    const sameName = await refusal(() =>
      root.transaction(async (trx) => {
        await trx.raw(
          `insert into office.shadow_campuses (id, org_id, name) values (gen_random_uuid(), ?, ?)`,
          [ORG.a, CAMPUS.aMain.name],
        );
        throw new Error('the database took the row');
      }),
    );

    expect(noName).toMatch(/violates check constraint/);
    expect(sameName).toMatch(/duplicate key value/);
  });
});
