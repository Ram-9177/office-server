import type { Knex } from 'knex';
import { LOGIN, SCHEMA } from '../knex';

/**
 * Row-level security (Nihal's build guide §3.2).
 *
 * The database itself refuses to show, or to take, a row of another organisation or campus.
 * It reads four values that the API sets at the start of every request's transaction, from the pass:
 *
 *   app.org_id            the organisation
 *   app.campus_scope      SINGLE, PARTIAL or ALL
 *   app.campus_id         the campus the person is working in now
 *   app.allowed_campuses  for PARTIAL: the campuses it names, separated by commas
 *
 * This migration makes three kinds of thing. All of them belong to `office_admin`.
 *
 * 1. Four readers, one for each value: `office.session_org_id()` and the three beside it. Each gives
 *    its value in its own type, or nothing when the value is not set. A value that is set but broken
 *    stops the statement. No other place in the database names the four settings.
 *
 * 2. The rule, `office.row_visible(...)`, in one place:
 *      - the row's organisation must be the pass's organisation; and
 *      - its campus must be the current campus (SINGLE), one of the named campuses (PARTIAL),
 *        or any campus of that organisation (ALL).
 *    With a value missing, or a scope it does not know, the rule answers "no" or "unknown".
 *    PostgreSQL shows a row, and takes a row, only on a clear "yes". So by default nothing is visible.
 *
 * 3. `office.protect_table(table)` switches row-level security on for a table, FORCES it, so that
 *    even the owner of the table is held to it, and gives the table the one policy, for reading and
 *    for every kind of writing. Every later migration that makes a table calls it once for that table.
 *
 * The policy hands the four values to the rule, each inside a small `(select ...)`. Written that way,
 * PostgreSQL works each value out once for a statement, not once for every row, and it can use an index
 * that starts with the organisation even when the query does not name the organisation. Measured on a
 * million rows: 0.1 to 0.2 s, against 0.5 to 2.3 s when the rule read the settings itself.
 *
 * Two things keep it that fast, and a test holds both:
 *   - the rule uses each of the four values exactly once. PostgreSQL folds a function into the query
 *     only then; otherwise it calls the function for every row;
 *   - the organisation comes first and stands alone (`row_org = pass_org and ...`), so that it can be
 *     looked up in an index.
 *
 * The readers and the rule are written with `return`, so PostgreSQL reads their text once, here, and
 * not again each time someone calls them.
 *
 * All of it lives in the database, made by this migration, so that no later change to the code can
 * alter what an earlier migration did.
 */
const COPIES: [table: string, campusColumn: string][] = [
  // A campus is its own campus.
  ['shadow_campuses', 'id'],
  ['shadow_departments', 'campus_id'],
  ['shadow_users', 'campus_id'],
];

/** What the API login may run: it asks the rule, with the four values, for every row it touches. */
const FOR_THE_API = [
  'session_org_id()',
  'session_campus_scope()',
  'session_campus_id()',
  'session_allowed_campuses()',
  'row_visible(uuid, uuid, uuid, text, uuid, uuid[])',
];
/** Protecting a table is the owner's act. Nobody else may even call it. */
const FOR_THE_OWNER_ONLY = ['protect_table(regclass, name)'];

export async function up(knex: Knex): Promise<void> {
  await knex.raw(`
    create function office.session_org_id() returns uuid
    language sql stable
    return nullif(current_setting('app.org_id', true), '')::uuid;

    create function office.session_campus_scope() returns text
    language sql stable
    return nullif(current_setting('app.campus_scope', true), '');

    create function office.session_campus_id() returns uuid
    language sql stable
    return nullif(current_setting('app.campus_id', true), '')::uuid;

    create function office.session_allowed_campuses() returns uuid[]
    language sql stable
    return string_to_array(nullif(current_setting('app.allowed_campuses', true), ''), ',')::uuid[];
  `);

  await knex.raw(`
    create function office.row_visible(
      row_org uuid, row_campus uuid,
      pass_org uuid, pass_scope text, pass_campus uuid, pass_campuses uuid[]
    ) returns boolean
    language sql immutable
    return row_org = pass_org
       and case pass_scope
             when 'ALL' then true
             when 'SINGLE' then row_campus = pass_campus
             when 'PARTIAL' then row_campus = any (pass_campuses)
             else false
           end;
  `);

  await knex.raw(`
    create function office.protect_table(target regclass, campus_column name default 'campus_id') returns void
    language plpgsql
    as $$
    declare
      rule constant text := format(
        'office.row_visible(org_id, %I, (select office.session_org_id()), (select office.session_campus_scope()), '
          || '(select office.session_campus_id()), (select office.session_allowed_campuses()))',
        campus_column
      );
    begin
      execute format('alter table %s enable row level security', target);
      execute format('alter table %s force row level security', target);
      execute format('create policy office_scope on %s for all using (%s) with check (%s)', target, rule, rule);
    end
    $$;
  `);

  // Nothing here is open to everyone: each function is for the logins named, and for no one else.
  for (const each of [...FOR_THE_API, ...FOR_THE_OWNER_ONLY]) {
    await knex.raw(`revoke all on function ??.${each} from public`, [SCHEMA]);
  }
  for (const each of FOR_THE_API) {
    await knex.raw(`grant execute on function ??.${each} to ??`, [SCHEMA, LOGIN.app]);
  }

  for (const [table, campusColumn] of COPIES) {
    await knex.raw('select ??.protect_table(?::regclass, ?)', [
      SCHEMA,
      `${SCHEMA}.${table}`,
      campusColumn,
    ]);
  }
}

export async function down(knex: Knex): Promise<void> {
  for (const [table] of COPIES) {
    await knex.raw('drop policy if exists office_scope on ??.??', [SCHEMA, table]);
    await knex.raw('alter table ??.?? no force row level security', [SCHEMA, table]);
    await knex.raw('alter table ??.?? disable row level security', [SCHEMA, table]);
  }
  for (const each of [...FOR_THE_OWNER_ONLY, ...FOR_THE_API]) {
    await knex.raw(`drop function ??.${each}`, [SCHEMA]);
  }
}
