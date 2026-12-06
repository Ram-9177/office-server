import type { Knex } from 'knex';
import { LOGIN, SCHEMA } from '../knex';

/**
 * Businesses and Matters: the two levels every paper is filed under (the plan, "Businesses and Matters").
 *
 * `office.businesses`: one institution, company or trust the Chairman runs. Its short code is on every
 * folder and every stamped file name, so the database itself refuses to change it. A Business is closed,
 * never deleted: the API login is given no right to delete. `limited` hides it from everyone who is not
 * named for it.
 *
 * `office.matters`: one task, project or deal inside a Business, like one physical office file. A standing
 * Matter never ends; a project Matter is closed when the work is done. Two Matters that turn out to be
 * the same are merged: the one that goes keeps its row, and says which Matter it went into.
 *
 * A role can now name a Business that exists: `user_roles.business_id` points at it. The API may give a
 * role and end one (it writes `ends_at`, and nothing else of a role that was given).
 */
export async function up(knex: Knex): Promise<void> {
  await knex.raw(`
    create function office.refuse_code_change() returns trigger
    language plpgsql
    as $$
    begin
      raise exception 'The short code of a Business never changes.';
    end
    $$;
    revoke all on function office.refuse_code_change() from public;
  `);

  await knex.raw(`
    create table office.businesses (
      id uuid primary key default gen_random_uuid(),
      org_id uuid not null,
      campus_id uuid not null,
      code text not null,
      name text not null,
      kind text not null,
      limited boolean not null default false,
      state text not null default 'open',
      closed_at timestamptz,
      closed_reason text,
      created_by uuid not null,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      constraint businesses_id_org_id_unique unique (id, org_id),
      constraint businesses_code_once_in_an_office unique (campus_id, code),
      constraint businesses_campus_of_the_organisation
        foreign key (campus_id, org_id) references office.shadow_campuses (id, org_id),
      constraint businesses_code_is_short check (code ~ '^[A-Z0-9]{2,6}$'),
      constraint businesses_name_not_blank check (btrim(name) <> ''),
      constraint businesses_kind_is_known check (kind in ('institution', 'company', 'trust', 'office')),
      constraint businesses_state_is_known check (state in ('open', 'closed')),
      constraint businesses_closed_says_when_and_why
        check ((state = 'closed') = (closed_at is not null and closed_reason is not null))
    );
    create unique index businesses_name_once_in_an_office
      on office.businesses (campus_id, lower(name));
    create trigger businesses_code_never_changes
      before update of code on office.businesses
      for each row when (old.code is distinct from new.code)
      execute function office.refuse_code_change();
  `);

  await knex.raw(`
    create table office.matters (
      id uuid primary key default gen_random_uuid(),
      org_id uuid not null,
      campus_id uuid not null,
      business_id uuid not null,
      title text not null,
      kind text not null,
      state text not null default 'open',
      closed_at timestamptz,
      closed_reason text,
      merged_into uuid,
      created_by uuid not null,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      constraint matters_id_org_id_unique unique (id, org_id),
      constraint matters_campus_of_the_organisation
        foreign key (campus_id, org_id) references office.shadow_campuses (id, org_id),
      constraint matters_business
        foreign key (business_id, org_id) references office.businesses (id, org_id),
      constraint matters_merged_into
        foreign key (merged_into, org_id) references office.matters (id, org_id),
      constraint matters_title_not_blank check (btrim(title) <> ''),
      constraint matters_kind_is_known check (kind in ('standing', 'project')),
      constraint matters_state_is_known check (state in ('open', 'closed', 'merged')),
      constraint matters_merged_says_into_which check ((state = 'merged') = (merged_into is not null)),
      constraint matters_not_merged_into_itself check (merged_into is null or merged_into <> id),
      constraint matters_closed_says_when_and_why
        check (state <> 'closed' or (closed_at is not null and closed_reason is not null))
    );
    -- One title once in a Business, among the Matters that are still in the pick lists or the archive.
    create unique index matters_title_once_in_a_business
      on office.matters (campus_id, business_id, lower(title)) where state <> 'merged';
    create index matters_of_a_business on office.matters (org_id, business_id, state);
  `);

  await knex.raw(`
    alter table office.user_roles
      add constraint user_roles_business
      foreign key (business_id, org_id) references office.businesses (id, org_id);
  `);

  for (const table of ['businesses', 'matters']) {
    await knex.raw('select ??.protect_table(?::regclass)', [SCHEMA, `${SCHEMA}.${table}`]);
    // Close, never delete: the API reads, adds and changes. It is given no right to remove.
    await knex.raw('grant select, insert, update on ??.?? to ??', [SCHEMA, table, LOGIN.app]);
  }
  // Giving a role adds a row. Ending one writes when it ends, and nothing else of it.
  await knex.raw('grant insert on ??.user_roles to ??', [SCHEMA, LOGIN.app]);
  await knex.raw('grant update (ends_at, updated_at) on ??.user_roles to ??', [SCHEMA, LOGIN.app]);
}

export async function down(knex: Knex): Promise<void> {
  await knex.raw(`
    revoke insert, update on office.user_roles from ${LOGIN.app};
    alter table office.user_roles drop constraint user_roles_business;
    drop table office.matters;
    drop table office.businesses;
    drop function office.refuse_code_change();
  `);
}
