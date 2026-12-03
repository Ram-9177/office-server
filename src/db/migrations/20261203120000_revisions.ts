import type { Knex } from 'knex';
import { LOGIN, SCHEMA } from '../knex';

/**
 * Stamped copies (the plan, "One file per document. Final is a stamp").
 *
 * `office.revisions`: each time a paper is marked Final, its working file is copied, frozen, into the
 * Records room, and this row says which copy it is: Rev 2, or Rev 2.1 for a small correction; who stamped
 * it, on whose word, why (the change note), and which saved version it was made from. A revision is
 * never changed and never removed here. It can be withdrawn, with who, when and why: the API may write
 * those three things and nothing else of a revision. A number is never used twice, withdrawn or not.
 *
 * `office.outward_copies`: each clean copy made for outside the office, from which revision, by whom
 * and when. Nothing that leaves shows a revision (law 7): the copy's name here has none. It only grows.
 */
export async function up(knex: Knex): Promise<void> {
  await knex.raw(`
    create table office.revisions (
      id uuid primary key default gen_random_uuid(),
      org_id uuid not null,
      campus_id uuid not null,
      document_id uuid not null,
      major integer not null,
      minor integer not null,
      change_note text not null,
      on_whose_word text,
      from_version_id uuid not null,
      vault_item_id text not null,
      file_name text not null,
      fingerprint text not null,
      size bigint not null,
      stamped_by uuid not null,
      stamped_at timestamptz not null,
      withdrawn_at timestamptz,
      withdrawn_by uuid,
      withdrawn_reason text,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      constraint revisions_id_org_id_unique unique (id, org_id),
      constraint revisions_campus_of_the_organisation
        foreign key (campus_id, org_id) references office.shadow_campuses (id, org_id),
      constraint revisions_document
        foreign key (document_id, org_id) references office.documents (id, org_id),
      constraint revisions_from_version
        foreign key (from_version_id, org_id) references office.versions (id, org_id),
      constraint revisions_number_once unique (campus_id, document_id, major, minor),
      constraint revisions_numbered check (major >= 1 and minor >= 0),
      constraint revisions_say_why check (btrim(change_note) <> ''),
      constraint revisions_size_is_real check (size > 0),
      constraint revisions_fingerprint_is_sha256 check (fingerprint ~ '^[0-9a-f]{64}$'),
      constraint revisions_withdrawn_says_who_when_and_why check (
        (withdrawn_at is null) = (withdrawn_by is null)
        and (withdrawn_at is null) = (withdrawn_reason is null)
      )
    );
    create index revisions_of_a_document
      on office.revisions (org_id, document_id, major desc, minor desc);
  `);

  await knex.raw(`
    create table office.outward_copies (
      id uuid primary key default gen_random_uuid(),
      org_id uuid not null,
      campus_id uuid not null,
      revision_id uuid not null,
      file_name text not null,
      fingerprint text not null,
      made_by uuid not null,
      made_at timestamptz not null,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      constraint outward_copies_campus_of_the_organisation
        foreign key (campus_id, org_id) references office.shadow_campuses (id, org_id),
      constraint outward_copies_revision
        foreign key (revision_id, org_id) references office.revisions (id, org_id),
      constraint outward_copies_fingerprint_is_sha256 check (fingerprint ~ '^[0-9a-f]{64}$')
    );
    create index outward_copies_of_a_revision on office.outward_copies (org_id, revision_id);
  `);

  for (const table of ['revisions', 'outward_copies']) {
    await knex.raw('select ??.protect_table(?::regclass)', [SCHEMA, `${SCHEMA}.${table}`]);
  }
  await knex.raw('select ??.append_only(?::regclass)', [SCHEMA, `${SCHEMA}.outward_copies`]);
  await knex.raw('grant select, insert on ??.revisions, ??.outward_copies to ??', [
    SCHEMA,
    SCHEMA,
    LOGIN.app,
  ]);
  // Withdrawing writes who, when and why. Nothing else of a stamped copy ever changes.
  await knex.raw(
    'grant update (withdrawn_at, withdrawn_by, withdrawn_reason, updated_at) on ??.revisions to ??',
    [SCHEMA, LOGIN.app],
  );
}

export async function down(knex: Knex): Promise<void> {
  await knex.raw(`
    drop table office.outward_copies;
    drop table office.revisions;
  `);
}
