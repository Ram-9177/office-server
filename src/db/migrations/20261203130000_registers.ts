import type { Knex } from 'knex';
import { LOGIN, SCHEMA } from '../knex';

/**
 * The registers (the plan, "Register": inward and outward, numbered by the app, and where each final went).
 *
 * `office.register_entries`: one line for a paper that came in or went out. Its number runs through the
 * financial year, per office: `IN/2026-27/0001`. A number is given once and never used again. A line is
 * never removed: a wrong one is struck, with who, when and why, and keeps its number.
 * An outward line that names a stamped copy says where that final went: who received it, on what day,
 * how, who took it, and the proof. What the receiver answers later (their inward or tracking number, the
 * proof) may be added; nothing else of a line changes.
 *
 * `office.register_counters`: the last number given, per office, register and financial year.
 */
export async function up(knex: Knex): Promise<void> {
  await knex.raw(`
    create table office.register_counters (
      id uuid primary key default gen_random_uuid(),
      org_id uuid not null,
      campus_id uuid not null,
      direction text not null,
      fin_year text not null,
      last integer not null,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      constraint register_counters_campus_of_the_organisation
        foreign key (campus_id, org_id) references office.shadow_campuses (id, org_id),
      constraint register_counters_one_each unique (campus_id, direction, fin_year),
      constraint register_counters_direction check (direction in ('inward', 'outward')),
      constraint register_counters_counts_up check (last >= 1)
    );

    create table office.register_entries (
      id uuid primary key default gen_random_uuid(),
      org_id uuid not null,
      campus_id uuid not null,
      business_id uuid not null,
      direction text not null,
      fin_year text not null,
      seq integer not null,
      number text not null,
      entry_date date not null,
      party text not null,
      subject text not null,
      mode text not null,
      their_ref text,
      taken_by text,
      proof text,
      due_date date,
      kept_at text,
      document_id uuid,
      revision_id uuid,
      confidential boolean not null default false,
      entered_by uuid not null,
      entered_at timestamptz not null,
      struck_at timestamptz,
      struck_by uuid,
      struck_reason text,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      constraint register_entries_id_org_id_unique unique (id, org_id),
      constraint register_entries_campus_of_the_organisation
        foreign key (campus_id, org_id) references office.shadow_campuses (id, org_id),
      constraint register_entries_business
        foreign key (business_id, org_id) references office.businesses (id, org_id),
      constraint register_entries_document
        foreign key (document_id, org_id) references office.documents (id, org_id),
      constraint register_entries_revision
        foreign key (revision_id, org_id) references office.revisions (id, org_id),
      constraint register_entries_number_once unique (campus_id, number),
      constraint register_entries_seq_once unique (campus_id, direction, fin_year, seq),
      constraint register_entries_direction check (direction in ('inward', 'outward')),
      constraint register_entries_mode
        check (mode in ('hand', 'post', 'courier', 'email', 'other')),
      constraint register_entries_fin_year check (fin_year ~ '^[0-9]{4}-[0-9]{2}$'),
      constraint register_entries_says_who_and_what
        check (btrim(party) <> '' and btrim(subject) <> ''),
      -- Only what went out is a stamped copy, and a stamped copy belongs to a paper.
      constraint register_entries_revision_goes_out
        check (revision_id is null or (direction = 'outward' and document_id is not null)),
      constraint register_entries_struck_says_who_when_and_why check (
        (struck_at is null) = (struck_by is null)
        and (struck_at is null) = (struck_reason is null)
      )
    );
    create index register_entries_of_a_year
      on office.register_entries (org_id, campus_id, direction, fin_year, seq desc);
    create index register_entries_of_a_paper on office.register_entries (org_id, document_id);
  `);

  for (const table of ['register_counters', 'register_entries']) {
    await knex.raw('select ??.protect_table(?::regclass)', [SCHEMA, `${SCHEMA}.${table}`]);
  }
  await knex.raw('grant select, insert on ??.register_counters, ??.register_entries to ??', [
    SCHEMA,
    SCHEMA,
    LOGIN.app,
  ]);
  await knex.raw('grant update (last, updated_at) on ??.register_counters to ??', [
    SCHEMA,
    LOGIN.app,
  ]);
  // What the receiver answers later, and striking a wrong line. Nothing else of a line ever changes.
  await knex.raw(
    `grant update (their_ref, proof, due_date, kept_at, struck_at, struck_by, struck_reason, updated_at)
       on ??.register_entries to ??`,
    [SCHEMA, LOGIN.app],
  );
}

export async function down(knex: Knex): Promise<void> {
  await knex.raw(`
    drop table office.register_entries;
    drop table office.register_counters;
  `);
}
