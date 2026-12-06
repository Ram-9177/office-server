import { randomUUID } from 'node:crypto';
import type { Knex } from 'knex';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { inScope } from '../../src/db/scope';
import { CAMPUS, PERSON, ORG } from '../../src/db/seeds/people-and-structure';
import { resetDatabase } from '../../src/db/setup';
import { giveRole, BUSINESS } from '../support/roles';
import {
  adminOfTestDb,
  appOfTestDb,
  forbidden,
  refusal,
  rows,
  scopeOf,
  superuserOfTestDb,
} from './support';

let admin: Knex;
let app: Knex;
let root: Knex;
let anandIsManager: string;
let raviIsManager: string;

beforeAll(async () => {
  admin = adminOfTestDb();
  app = appOfTestDb();
  root = superuserOfTestDb();
  // History can never be emptied, so this file starts from a database made again.
  await resetDatabase(admin);
  anandIsManager = await giveRole(root, PERSON.anand, 'manager', {
    businessId: BUSINESS.uni.id,
  });
  await giveRole(root, PERSON.meena, 'cook');
  raviIsManager = await giveRole(root, PERSON.ravi, 'manager');
});
afterAll(async () => {
  await Promise.all([admin.destroy(), app.destroy(), root.destroy()]);
});

const asAnand = scopeOf(PERSON.anand);

describe('who holds which role (office.user_roles)', () => {
  const rolesSeen = (scope: Parameters<typeof inScope>[1]) =>
    inScope(app, scope, (trx) =>
      rows<{ role: string; business_id: string | null }>(
        trx,
        `select role, business_id from office.user_roles where role in ('manager', 'cook') order by role`,
      ),
    );

  // The seeds give the example people their real roles too; these tests look at the roles they gave.
  it('the API login reads the roles of the campuses of its pass, and no others', async () => {
    expect(await rolesSeen(asAnand)).toEqual([{ role: 'manager', business_id: BUSINESS.uni.id }]);
    expect(await rolesSeen(scopeOf(PERSON.meena))).toEqual([{ role: 'cook', business_id: null }]);
    expect(await rolesSeen(scopeOf(PERSON.anand, 'ALL'))).toHaveLength(2);
    expect(await rolesSeen(scopeOf(PERSON.ravi, 'ALL'))).toEqual([
      { role: 'manager', business_id: null },
    ]);
  });

  it('the API login gives a role and ends one, and can do nothing else to a role', async () => {
    const inside = (statement: string) =>
      refusal(() => inScope(app, asAnand, (trx) => trx.raw(statement)));

    // Giving and ending are the admin's screen (step 1.2). Each is taken here, and then undone, so
    // that nothing of this test is left behind.
    const takenThenUndone = (statement: string) =>
      refusal(() =>
        inScope(app, asAnand, async (trx) => {
          await trx.raw(statement);
          throw new Error('taken, then undone');
        }),
      );
    expect(
      await takenThenUndone(
        `insert into office.user_roles (org_id, campus_id, user_id, role)
         values ('${ORG.a}', '${CAMPUS.aMain.id}', '${PERSON.babu.id}', 'manager')`,
      ),
    ).toBe('taken, then undone');
    expect(await takenThenUndone(`update office.user_roles set ends_at = now()`)).toBe(
      'taken, then undone',
    );
    // What a role is, whose it is and where it holds never change once given.
    for (const column of ['role', 'user_id', 'business_id', 'campus_id', 'starts_at']) {
      expect(await inside(`update office.user_roles set ${column} = ${column}`), column).toMatch(
        /permission denied/,
      );
    }
    expect(await inside('delete from office.user_roles')).toMatch(/permission denied/);
  });

  it("a person's roles are found through an index, by organisation and person, on every request", async () => {
    const plan = await inScope(app, asAnand, async (trx) => {
      await trx.raw('set local enable_seqscan = off');
      const lines = await rows<{ 'QUERY PLAN': string }>(
        trx,
        `explain (costs off) select id from office.user_roles where user_id = '${PERSON.anand.id}'`,
      );
      return lines.map((line) => line['QUERY PLAN']).join('\n');
    });

    expect(plan).toMatch(/Index Cond: \(\(org_id = .*\) AND \(user_id = /);
  });

  it('each index starts with the organisation, then what the lookup names', async () => {
    const indexes = await rows<{ name: string; on: string }>(
      root,
      `select indexname::text as name, regexp_replace(indexdef, '^.*USING btree ', '') as on
         from pg_indexes
        where schemaname = 'office' and tablename in ('user_roles', 'history', 'setting_values')
          and indexname not like '%pkey' and indexname not like '%unique'
        order by 1`,
    );

    expect(indexes).toEqual([
      { name: 'history_of_a_record', on: '(org_id, record_id, seq)' },
      {
        name: 'setting_values_of_a_key',
        on: '(org_id, campus_id, key, effective_from DESC, seq DESC)',
      },
      { name: 'user_roles_of_a_person', on: '(org_id, user_id)' },
    ]);
  });

  it('a role must end after it starts', async () => {
    const message = await refusal(() =>
      giveRole(root, PERSON.babu, 'cook', {
        startsAt: '2026-11-11T09:00:00+05:30',
        endsAt: '2026-11-11T09:00:00+05:30',
      }),
    );

    expect(message).toMatch(/user_roles_ends_after_it_starts/);
  });

  it('a role is written as its key, like staff, never as the words a person reads', async () => {
    expect(await refusal(() => giveRole(root, PERSON.babu, 'Office staff'))).toMatch(
      /user_roles_role_is_a_key/,
    );
  });

  it('is held in a campus of the same organisation, never in a campus of another', async () => {
    const message = await refusal(() =>
      giveRole(root, PERSON.babu, 'cook', { campusId: CAMPUS.bNorth.id }),
    );

    expect(message).toMatch(/user_roles_campus_of_the_organisation/);
  });
});

/** A history row as an act writes it. */
const historyRow = (over: Record<string, unknown> = {}) => ({
  org_id: ORG.a,
  campus_id: CAMPUS.aMain.id,
  business_id: BUSINESS.uni.id,
  at: '2026-11-11T09:05:00+05:30',
  actor_id: PERSON.anand.id,
  role: 'manager',
  assignment_id: anandIsManager,
  act: 'office.request.raise',
  record_type: 'request',
  record_id: randomUUID(),
  change: JSON.stringify({ after: { status: 'RAISED' } }),
  ...over,
});
const writeHistory = async (over: Record<string, unknown> = {}): Promise<string> => {
  const [written] = await inScope(app, asAnand, (trx) =>
    trx
      .withSchema('office')
      .table('history')
      .insert(historyRow(over))
      .returning<{ id: string }[]>('id'),
  );
  if (written === undefined) throw new Error('The history row was not written.');
  return written.id;
};

describe('the history (office.history)', () => {
  it('the API login adds a row and reads it back; rows keep the order they were written in', async () => {
    const record = randomUUID();
    await writeHistory({ record_id: record, act: 'office.request.raise' });
    await writeHistory({ record_id: record, act: 'office.request.approve' });

    const found = await inScope(app, asAnand, (trx) =>
      rows<{ act: string; role: string; actor_id: string; change: unknown }>(
        trx,
        'select act, role, actor_id, change from office.history where record_id = ? order by seq',
        [record],
      ),
    );

    expect(found).toEqual([
      {
        act: 'office.request.raise',
        role: 'manager',
        actor_id: PERSON.anand.id,
        change: { after: { status: 'RAISED' } },
      },
      {
        act: 'office.request.approve',
        role: 'manager',
        actor_id: PERSON.anand.id,
        change: { after: { status: 'RAISED' } },
      },
    ]);
  });

  it('is kept apart like every table: another campus and another organisation see none of it', async () => {
    await writeHistory();
    const count = (scope: Parameters<typeof inScope>[1]) =>
      inScope(app, scope, (trx) =>
        rows<{ n: number }>(trx, 'select count(*)::int as n from office.history'),
      );

    expect((await count(asAnand))[0]?.n).toBeGreaterThan(0);
    expect(await count(scopeOf(PERSON.meena))).toEqual([{ n: 0 }]);
    expect(await count(scopeOf(PERSON.ravi, 'ALL'))).toEqual([{ n: 0 }]);
  });

  it('office_app cannot update or delete a history row, nor empty the table', async () => {
    await writeHistory();
    const inside = (statement: string) =>
      refusal(() => inScope(app, asAnand, (trx) => trx.raw(statement)));

    expect(await inside(`update office.history set role = 'cook'`)).toMatch(/permission denied/);
    expect(await inside('delete from office.history')).toMatch(/permission denied/);
    expect(await forbidden(app, 'truncate office.history', 'select 1')).toMatch(
      /permission denied/,
    );
  });

  it('nor can the owner of the tables: a row, once written, stays as it is', async () => {
    const written = await writeHistory();
    const inside = (statement: string) =>
      refusal(() => inScope(admin, asAnand, (trx) => trx.raw(statement)));
    const never = /never changed and never removed/;

    expect(await inside(`update office.history set role = 'cook'`)).toMatch(never);
    expect(await inside('delete from office.history')).toMatch(never);
    expect(await refusal(() => admin.raw('truncate office.history'))).toMatch(never);
    // Not even PostgreSQL's first login, which no rule of ours holds otherwise.
    expect(
      await refusal(() => root.raw('delete from office.history where id = ?', [written])),
    ).toMatch(never);
    expect(await rows(root, 'select role from office.history where id = ?', [written])).toEqual([
      { role: 'manager' },
    ]);
  });

  it('a row says what was done as a permission, on which kind of record, and what changed as a list of names and values', async () => {
    expect(await refusal(() => writeHistory({ act: 'raised a request' }))).toMatch(
      /history_act_is_a_permission/,
    );
    expect(await refusal(() => writeHistory({ record_type: 'Purchase Request' }))).toMatch(
      /history_record_type_is_a_key/,
    );
    expect(await refusal(() => writeHistory({ change: JSON.stringify('approved') }))).toMatch(
      /history_change_is_an_object/,
    );
    expect(await refusal(() => writeHistory({ change: JSON.stringify([1, 2]) }))).toMatch(
      /history_change_is_an_object/,
    );
  });

  it('points at the assignment the act was done under, of the same organisation', async () => {
    expect(await refusal(() => writeHistory({ assignment_id: randomUUID() }))).toMatch(
      /history_assignment/,
    );
    expect(await refusal(() => writeHistory({ assignment_id: raviIsManager }))).toMatch(
      /history_assignment/,
    );
  });

  it('an assignment that an act was done under cannot be removed, even by the owner', async () => {
    await writeHistory();

    const message = await refusal(() =>
      inScope(admin, asAnand, (trx) =>
        trx.raw('delete from office.user_roles where id = ?', [anandIsManager]),
      ),
    );

    expect(message).toMatch(/history_assignment/);
  });
});

/** A setting's value as an act writes it. */
const settingRow = (over: Record<string, unknown> = {}) => ({
  org_id: ORG.a,
  campus_id: CAMPUS.aMain.id,
  business_id: BUSINESS.uni.id,
  key: 'request.max_quantity',
  value: JSON.stringify(50),
  effective_from: '2026-11-11T00:00:00+05:30',
  set_at: '2026-11-10T16:00:00+05:30',
  set_by: PERSON.anand.id,
  role: 'manager',
  assignment_id: anandIsManager,
  ...over,
});
const writeSetting = async (over: Record<string, unknown> = {}): Promise<string> => {
  const [written] = await inScope(app, asAnand, (trx) =>
    trx
      .withSchema('office')
      .table('setting_values')
      .insert(settingRow(over))
      .returning<{ id: string }[]>('id'),
  );
  if (written === undefined) throw new Error('The value was not written.');
  return written.id;
};

describe('the values of settings (office.setting_values)', () => {
  it('the API login adds a value and reads it back, of any kind a setting needs', async () => {
    await writeSetting({ key: 'test.a_number', value: JSON.stringify(2.5) });
    await writeSetting({ key: 'test.a_time', value: JSON.stringify('17:00') });
    await writeSetting({ key: 'test.a_switch', value: JSON.stringify(true) });

    const found = await inScope(app, asAnand, (trx) =>
      rows<{ key: string; value: unknown }>(
        trx,
        `select key, value from office.setting_values where key like 'test.%' order by key`,
      ),
    );

    expect(found).toEqual([
      { key: 'test.a_number', value: 2.5 },
      { key: 'test.a_switch', value: true },
      { key: 'test.a_time', value: '17:00' },
    ]);
  });

  it('a value, once written, is never changed or removed: by the API login, by the owner, by anyone', async () => {
    const written = await writeSetting();
    const never = /never changed and never removed/;
    const inside = (db: Knex, statement: string) =>
      refusal(() => inScope(db, asAnand, (trx) => trx.raw(statement)));

    expect(await inside(app, `update office.setting_values set value = '99'`)).toMatch(
      /permission denied/,
    );
    expect(await inside(app, 'delete from office.setting_values')).toMatch(/permission denied/);
    expect(await inside(admin, `update office.setting_values set value = '99'`)).toMatch(never);
    expect(await inside(admin, 'delete from office.setting_values')).toMatch(never);
    expect(await refusal(() => admin.raw('truncate office.setting_values'))).toMatch(never);
    expect(
      await rows(root, 'select value from office.setting_values where id = ?', [written]),
    ).toEqual([{ value: 50 }]);
  });

  it('is kept apart like every table', async () => {
    await writeSetting();
    const count = (scope: Parameters<typeof inScope>[1]) =>
      inScope(app, scope, (trx) =>
        rows<{ n: number }>(trx, 'select count(*)::int as n from office.setting_values'),
      );

    expect((await count(asAnand))[0]?.n).toBeGreaterThan(0);
    expect(await count(scopeOf(PERSON.ravi, 'ALL'))).toEqual([{ n: 0 }]);
  });

  it('a setting is named by a key, like request.max_quantity', async () => {
    expect(await refusal(() => writeSetting({ key: 'Max quantity' }))).toMatch(
      /setting_values_key_is_a_key/,
    );
  });
});

describe('making a table append-only', () => {
  it('gives it both guards, switched on; and there the API login may read and add, and nothing else', async () => {
    const guarded = await rows<{ table_name: string; guards: string; rights: string }>(
      root,
      `select c.relname::text as table_name,
              (select string_agg(t.tgname::text, ',' order by t.tgname) from pg_trigger t
                where t.tgrelid = c.oid and t.tgname like 'append_only%' and t.tgenabled = 'O') as guards,
              (select string_agg(g.privilege_type::text, ',' order by g.privilege_type)
                 from information_schema.role_table_grants g
                where g.table_schema = 'office' and g.table_name = c.relname and g.grantee = 'office_app') as rights
         from pg_class c
        where c.relnamespace = 'office'::regnamespace
          and exists (select 1 from pg_trigger t where t.tgrelid = c.oid and t.tgname like 'append_only%')
        order by 1`,
    );

    // A new append-only table is added to this list by name.
    const kept = { guards: 'append_only_rows,append_only_table', rights: 'INSERT,SELECT' };
    expect(guarded).toEqual([
      { table_name: 'ai_calls', ...kept },
      { table_name: 'ai_uses', ...kept },
      { table_name: 'door_log', ...kept },
      { table_name: 'edit_notes', ...kept },
      { table_name: 'edit_sessions', ...kept },
      {
        table_name: 'history',
        guards: 'append_only_rows,append_only_table',
        rights: 'INSERT,SELECT',
      },
      { table_name: 'inbox', ...kept },
      { table_name: 'mail_sends', ...kept },
      { table_name: 'outward_copies', ...kept },
      { table_name: 'print_scans', ...kept },
      { table_name: 'prints', ...kept },
      {
        table_name: 'setting_values',
        guards: 'append_only_rows,append_only_table',
        rights: 'INSERT,SELECT',
      },
      { table_name: 'sign_ins', ...kept },
      { table_name: 'versions', ...kept },
      { table_name: 'voice_clips', ...kept },
      { table_name: 'voice_notes', ...kept },
    ]);
  });

  it('is the act of the owner of the tables: the API login cannot do it, nor undo it', async () => {
    expect(await refusal(() => app.raw(`select office.append_only('office.history')`))).toMatch(
      /permission denied/,
    );
    expect(
      await forbidden(app, 'drop trigger append_only_rows on office.history', 'select 1'),
    ).toMatch(/must be owner of/);
    expect(
      await forbidden(
        app,
        'alter table office.history disable trigger append_only_rows',
        'alter table office.history enable trigger append_only_rows',
      ),
    ).toMatch(/must be owner of/);
  });
});
