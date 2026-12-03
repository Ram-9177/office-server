import type { Knex } from 'knex';
import { LOGIN, SCHEMA } from '../knex';

/**
 * Who holds which role, the history of every act, and the values of settings (build guide §3.3, and
 * Office's own laws 7 and 8).
 *
 * `office.user_roles`: a person holds a role in a campus, in one office or in every office of that
 * campus (`business_id` empty), from a moment and until a moment if those are given. The role is the
 * key of a role in the catalogue of permissions, in the code. `business_id` is proposed to Nihal
 * (Clash 4); businesses get a table of their own in step 1.1, and the reference to it comes then.
 *
 * `office.history`: one row for every act: who, the role used and the assignment it came from, the
 * office, when by Office's clock, what was done (the permission), on which record, and what changed.
 *
 * `office.setting_values`: the value of a setting from a moment on. Changing a setting adds a row;
 * the value that applies at a moment is the newest row that has begun by then, for the office if it
 * has one of its own, or else for the campus.
 *
 * History and the values of settings are append-only. `office.append_only(table)` gives a table two
 * triggers that refuse every change, every removal and every emptying, whoever asks: the API login,
 * which is also given no right to try, the owner of the tables, and PostgreSQL's first login. A later
 * migration makes another table append-only with the same one call.
 *
 * `seq` numbers the rows of an append-only table in the order they were written. Two acts can carry
 * the same moment (in a test the clock stands still), and the order must still be certain.
 *
 * Each index starts with the organisation, which row-level security always supplies, and then names
 * what its lookup names: the roles of a person, the history of a record, the values of a key.
 *
 * A person is kept as an id, with no reference to the copy of people: the platform owns that copy and
 * may refresh it, and the history must outlast anyone who leaves. A campus is referenced, together
 * with its organisation.
 */
export async function up(knex: Knex): Promise<void> {
  await knex.raw(`
    create function office.refuse_change() returns trigger
    language plpgsql
    as $$
    begin
      raise exception 'Rows of office.% are never changed and never removed. Add a new row instead.', tg_table_name;
    end
    $$;

    create function office.append_only(target regclass) returns void
    language plpgsql
    as $$
    begin
      execute format(
        'create trigger append_only_rows before update or delete on %s for each row execute function office.refuse_change()',
        target
      );
      execute format(
        'create trigger append_only_table before truncate on %s for each statement execute function office.refuse_change()',
        target
      );
    end
    $$;

    revoke all on function office.refuse_change() from public;
    revoke all on function office.append_only(regclass) from public;
  `);

  await knex.raw(`
    create table office.user_roles (
      id uuid primary key default gen_random_uuid(),
      org_id uuid not null,
      campus_id uuid not null,
      user_id uuid not null,
      role text not null,
      business_id uuid,
      starts_at timestamptz,
      ends_at timestamptz,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      constraint user_roles_id_org_id_unique unique (id, org_id),
      constraint user_roles_campus_of_the_organisation
        foreign key (campus_id, org_id) references office.shadow_campuses (id, org_id),
      constraint user_roles_role_is_a_key check (role ~ '^[a-z][a-z0-9_]*$'),
      constraint user_roles_ends_after_it_starts
        check (starts_at is null or ends_at is null or ends_at > starts_at)
    );
    create index user_roles_of_a_person on office.user_roles (org_id, user_id);
  `);

  await knex.raw(`
    create table office.history (
      id uuid primary key default gen_random_uuid(),
      seq bigint generated always as identity,
      org_id uuid not null,
      campus_id uuid not null,
      business_id uuid,
      at timestamptz not null,
      actor_id uuid not null,
      role text not null,
      assignment_id uuid not null,
      act text not null,
      record_type text not null,
      record_id uuid not null,
      change jsonb not null,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      constraint history_campus_of_the_organisation
        foreign key (campus_id, org_id) references office.shadow_campuses (id, org_id),
      constraint history_assignment
        foreign key (assignment_id, org_id) references office.user_roles (id, org_id),
      constraint history_act_is_a_permission check (act ~ '^office\\.[a-z][a-z0-9]*\\.[a-z][a-z0-9]*$'),
      constraint history_record_type_is_a_key check (record_type ~ '^[a-z][a-z0-9_]*$'),
      constraint history_change_is_an_object check (jsonb_typeof(change) = 'object')
    );
    create index history_of_a_record on office.history (org_id, record_id, seq);
  `);

  await knex.raw(`
    create table office.setting_values (
      id uuid primary key default gen_random_uuid(),
      seq bigint generated always as identity,
      org_id uuid not null,
      campus_id uuid not null,
      business_id uuid,
      key text not null,
      value jsonb not null,
      effective_from timestamptz not null,
      set_at timestamptz not null,
      set_by uuid not null,
      role text not null,
      assignment_id uuid not null,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      constraint setting_values_campus_of_the_organisation
        foreign key (campus_id, org_id) references office.shadow_campuses (id, org_id),
      constraint setting_values_assignment
        foreign key (assignment_id, org_id) references office.user_roles (id, org_id),
      constraint setting_values_key_is_a_key check (key ~ '^[a-z][a-z0-9_]*(\\.[a-z][a-z0-9_]*)*$')
    );
    create index setting_values_of_a_key
      on office.setting_values (org_id, campus_id, key, effective_from desc, seq desc);
  `);

  for (const table of ['user_roles', 'history', 'setting_values']) {
    await knex.raw('select ??.protect_table(?::regclass)', [SCHEMA, `${SCHEMA}.${table}`]);
  }
  for (const table of ['history', 'setting_values']) {
    await knex.raw('select ??.append_only(?::regclass)', [SCHEMA, `${SCHEMA}.${table}`]);
  }

  // The API reads who holds which role; giving and ending a role comes with its screen, in step 1.2.
  await knex.raw('grant select on ??.user_roles to ??', [SCHEMA, LOGIN.app]);
  // It adds to the history and to the values of settings, and reads them. Nothing more, ever.
  await knex.raw('grant select, insert on ??.history, ??.setting_values to ??', [
    SCHEMA,
    SCHEMA,
    LOGIN.app,
  ]);
}

export async function down(knex: Knex): Promise<void> {
  await knex.raw(`
    drop table office.setting_values;
    drop table office.history;
    drop table office.user_roles;
    drop function office.append_only(regclass);
    drop function office.refuse_change();
  `);
}
