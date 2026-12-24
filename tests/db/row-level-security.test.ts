import type { Knex } from 'knex';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { inScope } from '../../src/db/scope';
import { CAMPUS, PERSON, ORG } from '../../src/db/seeds/people-and-structure';
import {
  adminOfTestDb,
  appOfTestDb,
  forbidden,
  makeNotesTable,
  refusal,
  rows,
  scopeOf,
  superuserOfTestDb,
} from './support';

let admin: Knex;
let app: Knex;
let root: Knex;
beforeAll(async () => {
  admin = adminOfTestDb();
  app = appOfTestDb();
  root = superuserOfTestDb();
  await makeNotesTable(admin);
  await root.raw('truncate office.test_notes');
});
afterAll(async () => {
  await root.raw('drop table if exists office.test_notes');
  await Promise.all([admin.destroy(), app.destroy(), root.destroy()]);
});

const AT_MAIN = [
  'Anand',
  'Babu',
  'Kiran',
  'Anil',
  'Suresh',
  'Mohan',
  'Dr Iyer',
  'Ms Farah',
  'Divya',
  'Sagar',
  'Arjun',
  'Dr Rao',
  'Mr Das',
];

/** The names a login sees in the copy of people, inside a scope. */
async function peopleSeen(db: Knex, scope: Parameters<typeof inScope>[1]): Promise<string[]> {
  const found = await inScope(db, scope, (trx) =>
    trx
      .withSchema('office')
      .table('shadow_users')
      .select<{ display_name: string }[]>('display_name')
      .orderBy('id'),
  );
  return found.map((person) => person.display_name);
}
async function namesSeen(
  db: Knex,
  table: string,
  scope: Parameters<typeof inScope>[1],
): Promise<string[]> {
  const found = await inScope(db, scope, (trx) =>
    trx.withSchema('office').table(table).select<{ name: string }[]>('name').orderBy('name'),
  );
  return found.map((row) => row.name);
}

describe('a pass for one campus (SINGLE)', () => {
  it('Anand, at the main campus, sees the thirteen people of his campus and nobody else', async () => {
    expect(await peopleSeen(app, scopeOf(PERSON.anand))).toEqual(AT_MAIN);
  });

  it('Meena, at the other campus of the same organisation, sees only her own campus', async () => {
    expect(await peopleSeen(app, scopeOf(PERSON.meena))).toEqual(['Meena']);
  });

  it('Ravi and Sunita, at the other organisation, each see only their own campus', async () => {
    expect(await peopleSeen(app, scopeOf(PERSON.ravi))).toEqual(['Ravi']);
    expect(await peopleSeen(app, scopeOf(PERSON.sunita))).toEqual(['Sunita']);
  });

  it('the same holds for the campuses and the departments themselves', async () => {
    expect(await namesSeen(app, 'shadow_campuses', scopeOf(PERSON.anand))).toEqual(['Head Office']);
    expect(await namesSeen(app, 'shadow_campuses', scopeOf(PERSON.ravi))).toEqual(['North Office']);
    expect(await namesSeen(app, 'shadow_departments', scopeOf(PERSON.meena))).toEqual([
      'Secretariat',
    ]);
    expect((await namesSeen(app, 'shadow_departments', scopeOf(PERSON.anand))).length).toBe(6);
  });
});

describe('a pass for several campuses (PARTIAL)', () => {
  it('sees the campuses it names, and only those', async () => {
    const both = scopeOf(PERSON.anand, 'PARTIAL', [CAMPUS.aMain.id, CAMPUS.aCity.id]);
    const onlyCity = scopeOf(PERSON.meena, 'PARTIAL', [CAMPUS.aCity.id]);

    expect(await peopleSeen(app, both)).toEqual([...AT_MAIN, 'Meena']);
    expect(await peopleSeen(app, onlyCity)).toEqual(['Meena']);
    expect(await namesSeen(app, 'shadow_campuses', both)).toEqual(['City Office', 'Head Office']);
  });

  it('sees nothing of a campus of another organisation, even if the pass names it', async () => {
    const reachingOver = scopeOf(PERSON.anand, 'PARTIAL', [CAMPUS.aMain.id, CAMPUS.bNorth.id]);

    expect(await peopleSeen(app, reachingOver)).toEqual(AT_MAIN);
  });
});

describe('a pass for every campus (ALL)', () => {
  it('sees every campus of its own organisation and nothing of the other', async () => {
    expect(await peopleSeen(app, scopeOf(PERSON.anand, 'ALL'))).toEqual([...AT_MAIN, 'Meena']);
    expect(await peopleSeen(app, scopeOf(PERSON.ravi, 'ALL'))).toEqual(['Ravi', 'Sunita']);
    expect(await namesSeen(app, 'shadow_campuses', scopeOf(PERSON.sunita, 'ALL'))).toEqual([
      'North Office',
      'South Office',
    ]);
  });
});

describe('with no scope, or a broken one', () => {
  /** How many people the API login sees with exactly these values set for the transaction, and no others. */
  const peopleCountedWith = (values: Record<string, string>): Promise<number | undefined> =>
    app.transaction(async (trx) => {
      for (const [name, value] of Object.entries(values)) {
        await trx.raw('select set_config(?, ?, true)', [name, value]);
      }
      const found = await rows<{ n: number }>(
        trx,
        'select count(*)::int as n from office.shadow_users',
      );
      return found[0]?.n;
    });

  it('every table is empty: a query outside a request sees nothing', async () => {
    for (const table of ['shadow_users', 'shadow_campuses', 'shadow_departments', 'test_notes']) {
      expect(await rows(app, `select count(*)::int as n from office.${table}`)).toEqual([{ n: 0 }]);
    }
  });

  it('a organisation alone is not enough: without a kind of scope nothing shows', async () => {
    expect(await peopleCountedWith({ 'app.org_id': ORG.a })).toBe(0);
  });

  it('a kind of scope alone is not enough: without a organisation nothing shows', async () => {
    const everyCampus = { 'app.campus_scope': 'ALL' };
    const oneCampus = { 'app.campus_scope': 'SINGLE', 'app.campus_id': CAMPUS.aMain.id };
    const namedCampuses = {
      'app.campus_scope': 'PARTIAL',
      'app.allowed_campuses': CAMPUS.aMain.id,
    };

    expect(await peopleCountedWith(everyCampus)).toBe(0);
    expect(await peopleCountedWith({ ...everyCampus, 'app.org_id': '' })).toBe(0);
    expect(await peopleCountedWith(oneCampus)).toBe(0);
    expect(await peopleCountedWith(namedCampuses)).toBe(0);
  });

  it('a one-campus scope that names no campus shows nothing', async () => {
    const noCampus = { 'app.org_id': ORG.a, 'app.campus_scope': 'SINGLE' };

    expect(await peopleCountedWith(noCampus)).toBe(0);
    expect(await peopleCountedWith({ ...noCampus, 'app.campus_id': '' })).toBe(0);
  });

  it('a several-campus scope that names no campuses shows nothing, whatever campus it is working in', async () => {
    const noList = { 'app.org_id': ORG.a, 'app.campus_scope': 'PARTIAL' };

    expect(await peopleCountedWith(noList)).toBe(0);
    expect(await peopleCountedWith({ ...noList, 'app.campus_id': CAMPUS.aMain.id })).toBe(0);
    expect(await peopleSeen(app, scopeOf(PERSON.anand, 'PARTIAL', []))).toEqual([]);
  });

  it('a kind of scope that does not exist shows nothing', async () => {
    const strange = { ...scopeOf(PERSON.anand), campusScope: 'EVERYWHERE' as never };

    expect(await peopleSeen(app, strange)).toEqual([]);
  });

  it('a organisation that is not an id stops the statement, and shows nothing', async () => {
    const broken = { ...scopeOf(PERSON.anand), orgId: 'not-an-id' };

    expect(await refusal(() => peopleSeen(app, broken))).toMatch(
      /invalid input syntax for type uuid/,
    );
  });
});

describe('the owner of the tables is held to the same rule (FORCE)', () => {
  it('office_admin sees nothing without a scope', async () => {
    expect(await rows(admin, 'select count(*)::int as n from office.shadow_users')).toEqual([
      { n: 0 },
    ]);
  });

  it('office_admin inside a scope sees that scope, and no more', async () => {
    expect(await peopleSeen(admin, scopeOf(PERSON.ravi))).toEqual(['Ravi']);
  });
});

describe('every table is protected', () => {
  it('row-level security is on and forced on every table of ours, each with the one policy', async () => {
    const tables = await rows<{ name: string; on: boolean; forced: boolean; policies: string[] }>(
      root,
      `select c.relname as name, c.relrowsecurity as on, c.relforcerowsecurity as forced,
              coalesce((select array_agg(p.polname::text order by p.polname) from pg_policy p where p.polrelid = c.oid), '{}') as policies
         from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'office' and c.relkind = 'r' and c.relname not like 'knex\\_%'
          and c.relname <> 'instance'
        order by 1`,
    );

    // A new table is added to this list by name, and the loop below then checks that it is protected.
    expect(tables.map((table) => table.name)).toEqual([
      'ai_apps',
      'ai_cache',
      'ai_calls',
      'ai_connections',
      'ai_uses',
      'arrivals',
      // The Assistant (Batch 37): each person's own chats, their messages, and the words of their files.
      'assistant_chats',
      'assistant_files',
      'assistant_messages',
      'businesses',
      'connections',
      'document_texts',
      'documents',
      'door_log',
      'edit_notes',
      'edit_sessions',
      'editor_drafts',
      'history',
      'inbox',
      'letterheads',
      'logins',
      'mail_accounts',
      'mail_messages',
      'mail_notices',
      'mail_sends',
      'mailboxes',
      'matters',
      'outbox',
      'outward_copies',
      'paper_views',
      'password_resets',
      'print_scans',
      'prints',
      'register_counters',
      'register_entries',
      'revisions',
      'setting_values',
      'shadow_campuses',
      'shadow_departments',
      'shadow_users',
      'sign_ins',
      'sync_state',
      'test_notes',
      'user_roles',
      'version_texts',
      'versions',
      'voice_clips',
      'voice_notes',
    ]);
    for (const table of tables) {
      expect(table).toEqual({
        name: table.name,
        on: true,
        forced: true,
        policies: ['office_scope'],
      });
    }
  });

  it('the policy covers reading and every kind of writing, for every login', async () => {
    const policies = await rows<{
      tablename: string;
      cmd: string;
      roles: string;
      permissive: string;
    }>(
      root,
      `select tablename, cmd, roles::text, permissive from pg_policies where schemaname = 'office' order by 1`,
    );

    for (const policy of policies) {
      expect(policy).toEqual({
        tablename: policy.tablename,
        cmd: 'ALL',
        roles: '{public}',
        permissive: 'PERMISSIVE',
      });
    }
    expect(policies).toHaveLength(48);
  });

  it('the one table outside it, instance, holds only which office this is, written once and never changed', async () => {
    // The sign-in must know the office before anyone has a pass (Batch 16), so this table cannot be
    // behind a policy that needs one. It holds ids, the office's name and a moment: nothing about a person.
    const columns = await rows<{ name: string }>(
      root,
      `select column_name as name from information_schema.columns
        where table_schema = 'office' and table_name = 'instance' order by ordinal_position`,
    );
    expect(columns.map((each) => each.name)).toEqual([
      'id',
      'org_id',
      'campus_id',
      'office_name',
      'set_up_at',
    ]);
    const rights = await rows<{ may: string }>(
      root,
      `select privilege_type as may from information_schema.role_table_grants
        where table_schema = 'office' and table_name = 'instance' and grantee = 'office_app' order by 1`,
    );
    expect(rights.map((each) => each.may)).toEqual(['INSERT', 'SELECT']);
  });

  it("Knex's own two tables hold no office data, and the API login cannot read them at all", async () => {
    expect(await refusal(() => app.raw('select * from office.knex_migrations'))).toMatch(
      /permission denied/,
    );
    expect(await refusal(() => app.raw('select * from office.knex_migrations_lock'))).toMatch(
      /permission denied/,
    );
  });

  it('only the owner of the tables may protect a table', async () => {
    expect(
      await refusal(() => app.raw(`select office.protect_table('office.shadow_users')`)),
    ).toMatch(/permission denied/);
  });

  it('the API login cannot switch the protection off, open a door of its own, or change the rule', async () => {
    const yes = `create or replace function office.row_visible(
        row_org uuid, row_campus uuid, pass_org uuid, pass_scope text, pass_campus uuid, pass_campuses uuid[]
      ) returns boolean language sql immutable return true`;
    const tries: [statement: string, undo: string][] = [
      [
        'alter table office.test_notes disable row level security',
        'alter table office.test_notes enable row level security',
      ],
      [
        'alter table office.test_notes no force row level security',
        'alter table office.test_notes force row level security',
      ],
      ['drop policy office_scope on office.test_notes', 'select 1'],
      [
        'create policy wide_open on office.test_notes for all using (true)',
        'drop policy wide_open on office.test_notes',
      ],
      [yes, 'select 1'],
      ['drop function office.session_org_id() cascade', 'select 1'],
    ];

    for (const [statement, undo] of tries) {
      expect(await forbidden(app, statement, undo), statement).toMatch(
        /must be owner of|permission denied/,
      );
    }
  });

  it('asking PostgreSQL to leave row security out gets an error, never the rows', async () => {
    const message = await refusal(() =>
      app.transaction(async (trx) => {
        await trx.raw('set local row_security = off');
        await trx.raw('select count(*) from office.shadow_users');
      }),
    );

    expect(message).toMatch(/row-level security policy/);
  });

  it('nothing of ours is open to everyone: each function is for the logins named, and no one else', async () => {
    const rights = await rows<{ name: string; may_run: string }>(
      root,
      `select p.proname as name, p.proacl::text as may_run
         from pg_proc p where p.pronamespace = 'office'::regnamespace order by 1`,
    );
    const ownerOnly = '{office_admin=X/office_admin}';
    const bothLogins = '{office_admin=X/office_admin,office_app=X/office_admin}';

    expect(rights).toEqual([
      { name: 'append_only', may_run: ownerOnly },
      { name: 'protect_table', may_run: ownerOnly },
      { name: 'refuse_change', may_run: ownerOnly },
      { name: 'refuse_code_change', may_run: ownerOnly },
      { name: 'row_visible', may_run: bothLogins },
      { name: 'session_allowed_campuses', may_run: bothLogins },
      { name: 'session_campus_id', may_run: bothLogins },
      { name: 'session_campus_scope', may_run: bothLogins },
      { name: 'session_org_id', may_run: bothLogins },
    ]);
  });

  it('the API login holds no right on a table that the rule does not cover', async () => {
    // Emptying a table (TRUNCATE) ignores row-level security, and so does a reference to a row.
    const beyond = await rows<{ table_name: string; privilege_type: string }>(
      root,
      `select table_name, privilege_type from information_schema.role_table_grants
        where table_schema = 'office' and grantee = 'office_app'
          and privilege_type not in ('SELECT', 'INSERT', 'UPDATE', 'DELETE')`,
    );

    expect(beyond).toEqual([]);
  });
});

/**
 * PostgreSQL checks "no two rows the same" and "this row points at a real row" across the line:
 * row-level security does not apply to those two checks. So each of them must stay inside one
 * organisation by itself, or a refusal could tell someone that a row of another organisation exists.
 */
describe('what the database checks across the line stays inside one organisation', () => {
  it('every rule that forbids two rows the same names the organisation or the campus', async () => {
    const open = await rows<{ rule: string }>(
      root,
      `select i.indexrelid::regclass::text as rule
         from pg_index i
         join pg_class t on t.oid = i.indrelid
        where t.relnamespace = 'office'::regnamespace and t.relname not like 'knex\\_%'
          and i.indisunique and not i.indisprimary
          and not exists (
            select 1 from pg_attribute a
             where a.attrelid = i.indrelid and a.attnum = any (i.indkey)
               and a.attname in ('org_id', 'campus_id'))`,
    );

    expect(open).toEqual([]);
  });

  it('every reference from one table to another carries the organisation, and stays inside our schema', async () => {
    const references = await rows<{
      rule: string;
      to_schema: string;
      carries_organisation: boolean;
    }>(
      root,
      `select c.conname as rule, n.nspname as to_schema,
              exists (select 1 from pg_attribute a
                       where a.attrelid = c.conrelid and a.attnum = any (c.conkey) and a.attname = 'org_id')
                as carries_organisation
         from pg_constraint c
         join pg_class target on target.oid = c.confrelid
         join pg_namespace n on n.oid = target.relnamespace
        where c.contype = 'f' and c.connamespace = 'office'::regnamespace
        order by 1`,
    );

    expect(references.length).toBeGreaterThanOrEqual(3);
    for (const reference of references) {
      expect(reference).toEqual({
        rule: reference.rule,
        to_schema: 'office',
        carries_organisation: true,
      });
    }
  });
});

describe('the rule is cheap: a comparison for each row, never a function call', () => {
  /** The plan PostgreSQL makes for a statement of the API login, inside a scope. */
  const planOf = (statement: string): Promise<string[]> =>
    inScope(app, scopeOf(PERSON.anand), async (trx) => {
      // On tables this small PostgreSQL would read every row; say no to that, to see what an index can do.
      await trx.raw('set local enable_seqscan = off');
      const lines = await rows<{ 'QUERY PLAN': string }>(
        trx,
        `explain (verbose, costs off) ${statement}`,
      );
      return lines.map((line) => line['QUERY PLAN']);
    });
  const perRow = (plan: string[]) =>
    plan.filter((line) => /^\s*(Filter|Index Cond|Recheck Cond):/.test(line)).join('\n');

  it('the four values of the scope are read once for a statement, not once for every row', async () => {
    const plan = await planOf(
      `select display_name from office.shadow_users where display_name = 'Babu'`,
    );

    expect(plan.join('\n')).toMatch(/InitPlan/);
    expect(perRow(plan)).not.toMatch(/current_setting|row_visible|session_/);
    expect(perRow(plan)).toMatch(/campus_id = /);
  });

  it('an index that starts with the organisation is used, though the query does not name the organisation', async () => {
    const plan = await planOf(`select id from office.shadow_campuses where name = 'Head Office'`);
    const indexCondition = plan.filter((line) => /^\s*Index Cond:/.test(line)).join('\n');

    expect(plan.join('\n')).toMatch(/shadow_campuses_org_id_name_unique/);
    expect(indexCondition).toMatch(/org_id = /);
    expect(indexCondition).toMatch(/name = 'Head Office'/);
  });
});

describe('writing across the line', () => {
  const note = (trx: Knex.Transaction, orgId: string, campusId: string, text: string) =>
    trx
      .withSchema('office')
      .table('test_notes')
      .insert({ org_id: orgId, campus_id: campusId, note: text });
  const notesSeen = async (scope: Parameters<typeof inScope>[1]) =>
    (
      await inScope(app, scope, (trx) =>
        trx
          .withSchema('office')
          .table('test_notes')
          .select<{ note: string }[]>('note')
          .orderByRaw('note collate "C"'),
      )
    ).map((row) => row.note);

  it('a person can write a row for their own campus', async () => {
    await inScope(app, scopeOf(PERSON.anand), (trx) =>
      note(trx, ORG.a, CAMPUS.aMain.id, 'by Anand, main campus'),
    );
    await inScope(app, scopeOf(PERSON.ravi), (trx) =>
      note(trx, ORG.b, CAMPUS.bNorth.id, 'by Ravi, north campus'),
    );

    expect(await notesSeen(scopeOf(PERSON.anand))).toEqual(['by Anand, main campus']);
    expect(await notesSeen(scopeOf(PERSON.ravi))).toEqual(['by Ravi, north campus']);
  });

  it('cannot write a row for another organisation', async () => {
    const message = await refusal(() =>
      inScope(app, scopeOf(PERSON.anand), (trx) =>
        note(trx, ORG.b, CAMPUS.bNorth.id, 'sneaked into B'),
      ),
    );

    expect(message).toMatch(/row-level security policy/);
  });

  it('cannot write a row for another campus of their own organisation with a one-campus pass', async () => {
    const message = await refusal(() =>
      inScope(app, scopeOf(PERSON.anand), (trx) =>
        note(trx, ORG.a, CAMPUS.aCity.id, 'sneaked into the city campus'),
      ),
    );

    expect(message).toMatch(/row-level security policy/);
  });

  it('with a pass for every campus, can write for any campus of their own organisation only', async () => {
    await inScope(app, scopeOf(PERSON.anand, 'ALL'), (trx) =>
      note(trx, ORG.a, CAMPUS.aCity.id, 'by head office, city campus'),
    );
    const message = await refusal(() =>
      inScope(app, scopeOf(PERSON.anand, 'ALL'), (trx) =>
        note(trx, ORG.b, CAMPUS.bSouth.id, 'sneaked into B'),
      ),
    );

    expect(message).toMatch(/row-level security policy/);
    expect(await notesSeen(scopeOf(PERSON.meena))).toEqual(['by head office, city campus']);
  });

  it('cannot write anything with half a scope', async () => {
    const withOnly = (values: Record<string, string>) =>
      refusal(() =>
        app.transaction(async (trx) => {
          for (const [name, value] of Object.entries(values)) {
            await trx.raw('select set_config(?, ?, true)', [name, value]);
          }
          await note(trx, ORG.a, CAMPUS.aMain.id, 'written with half a scope');
        }),
      );

    expect(await withOnly({})).toMatch(/row-level security policy/);
    expect(await withOnly({ 'app.campus_scope': 'ALL' })).toMatch(/row-level security policy/);
    expect(await withOnly({ 'app.org_id': ORG.a })).toMatch(/row-level security policy/);
    expect(await withOnly({ 'app.org_id': ORG.a, 'app.campus_scope': 'SINGLE' })).toMatch(
      /row-level security policy/,
    );
  });

  it('cannot move a row of their own into another organisation', async () => {
    const message = await refusal(() =>
      inScope(app, scopeOf(PERSON.anand), (trx) =>
        trx
          .withSchema('office')
          .table('test_notes')
          .update({ org_id: ORG.b, campus_id: CAMPUS.bNorth.id }),
      ),
    );

    expect(message).toMatch(/row-level security policy/);
  });

  it("cannot change or remove another organisation's rows: for them, those rows are not there", async () => {
    const changed = await inScope(app, scopeOf(PERSON.anand, 'ALL'), (trx) =>
      trx
        .withSchema('office')
        .table('test_notes')
        .where('note', 'by Ravi, north campus')
        .update({ note: 'changed by Anand' }),
    );
    const removed = await inScope(app, scopeOf(PERSON.anand, 'ALL'), (trx) =>
      trx.withSchema('office').table('test_notes').where('note', 'by Ravi, north campus').delete(),
    );

    expect([changed, removed]).toEqual([0, 0]);
    expect(await notesSeen(scopeOf(PERSON.ravi))).toEqual(['by Ravi, north campus']);
  });

  it('in the end the table holds exactly what was allowed', async () => {
    const all = await rows<{ note: string }>(
      root,
      'select note from office.test_notes order by note collate "C"',
    );

    expect(all.map((row) => row.note)).toEqual([
      'by Anand, main campus',
      'by Ravi, north campus',
      'by head office, city campus',
    ]);
  });
});

describe('a scope lasts for its own transaction', () => {
  it('when the work fails, everything it did is undone', async () => {
    const message = await refusal(() =>
      inScope(app, scopeOf(PERSON.anand), async (trx) => {
        await trx
          .withSchema('office')
          .table('test_notes')
          .insert({ org_id: ORG.a, campus_id: CAMPUS.aMain.id, note: 'half-way' });
        throw new Error('the second half failed');
      }),
    );
    const left = await rows<{ n: number }>(
      root,
      `select count(*)::int as n from office.test_notes where note = 'half-way'`,
    );

    expect(message).toBe('the second half failed');
    expect(left).toEqual([{ n: 0 }]);
  });

  it('on the very same connection, the values are gone when the transaction ends', async () => {
    // A connection pool of its own, used by one call at a time, so it only ever opens one connection.
    const single = appOfTestDb();
    try {
      const inside = await inScope(single, scopeOf(PERSON.anand), (trx) =>
        rows<{ pid: number; n: number }>(
          trx,
          'select pg_backend_pid() as pid, (select count(*)::int from office.shadow_users) as n',
        ),
      );
      const after = await rows<{
        pid: number;
        org: string;
        campus: string;
        scope: string;
        allowed: string;
        n: number;
      }>(
        single,
        `select pg_backend_pid() as pid,
                current_setting('app.org_id', true) as org, current_setting('app.campus_id', true) as campus,
                current_setting('app.campus_scope', true) as scope, current_setting('app.allowed_campuses', true) as allowed,
                (select count(*)::int from office.shadow_users) as n`,
      );

      expect(inside[0]?.n).toBe(13);
      expect(after).toEqual([
        { pid: inside[0]?.pid, org: '', campus: '', scope: '', allowed: '', n: 0 },
      ]);
      expect(await peopleSeen(single, scopeOf(PERSON.ravi))).toEqual(['Ravi']);
    } finally {
      await single.destroy();
    }
  });
});
