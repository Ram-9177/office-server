import type { Knex } from 'knex';
import { LOGIN, SCHEMA } from '../knex';

/**
 * The Inbox, the papers, and their versions (the plan, "Where files live" and "Filing and indexing").
 *
 * `office.arrivals`: one row for each file waiting in the Inbox room: a file someone dropped in the app,
 * or one the sync noticed because it was saved straight into the shared Microsoft account. It keeps the
 * name the file came with, its fingerprint (SHA-256), and what the app suggests for its tags. Once filed
 * it points at the paper it became. The same file cannot wait twice. A file can be kept to the person who
 * dropped it until it is filed (`private_to`): a paper for a limited Business must not pass before the
 * whole office on its way in.
 *
 * `office.documents`: one row for each paper: its Business and Matter, its room, its title and tags, and
 * the id of its file in the vault. The file itself is never here (law 8). A paper is never deleted by
 * the API: a draft that is thrown away is marked removed, with who and when.
 *
 * `office.versions`: every saved state of a paper's file, numbered from 1, each with its fingerprint and
 * who saved it (empty when it was saved on the shared account and nobody was signed in to the app).
 * It only grows.
 *
 * `office.sync_state`: for each room, the place the app has read the vault's list of changes up to.
 */
export async function up(knex: Knex): Promise<void> {
  await knex.raw(`
    alter table office.matters
      add constraint matters_id_business_id_unique unique (id, business_id, org_id);
  `);

  await knex.raw(`
    create table office.arrivals (
      id uuid primary key default gen_random_uuid(),
      org_id uuid not null,
      campus_id uuid not null,
      vault_item_id text not null,
      name text not null,
      ext text not null,
      size bigint not null,
      fingerprint text not null,
      source text not null,
      arrived_at timestamptz not null,
      arrived_by uuid,
      private_to uuid,
      state text not null default 'waiting',
      suggested jsonb not null default '{}',
      document_id uuid,
      handled_at timestamptz,
      handled_by uuid,
      removed_reason text,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      constraint arrivals_id_org_id_unique unique (id, org_id),
      constraint arrivals_campus_of_the_organisation
        foreign key (campus_id, org_id) references office.shadow_campuses (id, org_id),
      constraint arrivals_name_not_blank check (btrim(name) <> ''),
      constraint arrivals_ext_is_plain check (ext ~ '^[a-z0-9]{0,8}$'),
      constraint arrivals_size_is_real check (size > 0),
      constraint arrivals_fingerprint_is_sha256 check (fingerprint ~ '^[0-9a-f]{64}$'),
      constraint arrivals_source_is_known check (source in ('upload', 'sync', 'scan', 'mail', 'ai')),
      constraint arrivals_state_is_known check (state in ('waiting', 'filed', 'removed')),
      constraint arrivals_suggested_is_an_object check (jsonb_typeof(suggested) = 'object'),
      constraint arrivals_handled_says_who_and_when
        check ((state = 'waiting') = (handled_at is null)),
      constraint arrivals_filed_points_at_its_paper check ((state = 'filed') = (document_id is not null)),
      constraint arrivals_removed_says_why check (state <> 'removed' or removed_reason is not null)
    );
    -- The same file cannot wait twice in one office's Inbox.
    create unique index arrivals_waiting_once
      on office.arrivals (campus_id, fingerprint) where state = 'waiting';
    create unique index arrivals_vault_item_once on office.arrivals (campus_id, vault_item_id);
    create index arrivals_of_an_office on office.arrivals (org_id, campus_id, state, arrived_at);
  `);

  await knex.raw(`
    create table office.documents (
      id uuid primary key default gen_random_uuid(),
      org_id uuid not null,
      campus_id uuid not null,
      business_id uuid not null,
      matter_id uuid not null,
      room text not null,
      title text not null,
      ext text not null,
      doc_type text not null,
      status text not null,
      current_revision text,
      party text,
      doc_date date,
      ref_no text,
      summary text,
      origin text not null,
      checked boolean not null default true,
      checked_by uuid,
      checked_at timestamptz,
      vault_item_id text not null,
      fingerprint text not null,
      size bigint not null,
      created_by uuid not null,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      removed_at timestamptz,
      removed_by uuid,
      constraint documents_id_org_id_unique unique (id, org_id),
      constraint documents_campus_of_the_organisation
        foreign key (campus_id, org_id) references office.shadow_campuses (id, org_id),
      constraint documents_business
        foreign key (business_id, org_id) references office.businesses (id, org_id),
      -- A paper's Business is always the Business of its Matter.
      constraint documents_matter_of_that_business
        foreign key (matter_id, business_id, org_id)
        references office.matters (id, business_id, org_id),
      constraint documents_room_is_known
        check (room in ('working', 'records', 'library', 'legacy', 'confidential')),
      constraint documents_title_not_blank check (btrim(title) <> ''),
      constraint documents_ext_is_plain check (ext ~ '^[a-z0-9]{0,8}$'),
      constraint documents_doc_type_is_a_key check (doc_type ~ '^[a-z][a-z0-9_]*$'),
      constraint documents_status_is_known
        check (status in ('draft', 'final', 'record', 'reference', 'legacy')),
      constraint documents_origin_is_known
        check (origin in ('upload', 'sync', 'scan', 'mail', 'ai', 'legacy', 'new')),
      constraint documents_size_is_real check (size > 0),
      constraint documents_fingerprint_is_sha256 check (fingerprint ~ '^[0-9a-f]{64}$'),
      constraint documents_checked_says_who
        check (checked_by is null or checked_at is not null),
      constraint documents_removed_says_who_and_when
        check ((removed_at is null) = (removed_by is null))
    );
    -- One title once in a Matter, for each kind of file, among the papers that are still there.
    create unique index documents_title_once_in_a_matter
      on office.documents (campus_id, matter_id, lower(title), ext) where removed_at is null;
    create unique index documents_vault_item_once on office.documents (campus_id, vault_item_id);
    create index documents_of_a_matter on office.documents (org_id, matter_id, updated_at desc);
    create index documents_by_fingerprint on office.documents (org_id, campus_id, fingerprint);

    alter table office.arrivals
      add constraint arrivals_document
      foreign key (document_id, org_id) references office.documents (id, org_id);
  `);

  await knex.raw(`
    create table office.versions (
      id uuid primary key default gen_random_uuid(),
      org_id uuid not null,
      campus_id uuid not null,
      document_id uuid not null,
      n integer not null,
      vault_version_id text not null,
      fingerprint text not null,
      size bigint not null,
      saved_at timestamptz not null,
      saved_by uuid,
      note text,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      constraint versions_id_org_id_unique unique (id, org_id),
      constraint versions_campus_of_the_organisation
        foreign key (campus_id, org_id) references office.shadow_campuses (id, org_id),
      constraint versions_document
        foreign key (document_id, org_id) references office.documents (id, org_id),
      constraint versions_numbered_from_one check (n >= 1),
      constraint versions_number_once unique (campus_id, document_id, n),
      constraint versions_size_is_real check (size > 0),
      constraint versions_fingerprint_is_sha256 check (fingerprint ~ '^[0-9a-f]{64}$')
    );
    create index versions_by_fingerprint on office.versions (org_id, campus_id, fingerprint);
  `);

  await knex.raw(`
    create table office.sync_state (
      id uuid primary key default gen_random_uuid(),
      org_id uuid not null,
      campus_id uuid not null,
      room text not null,
      vault_cursor text,
      checked_at timestamptz not null,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      constraint sync_state_campus_of_the_organisation
        foreign key (campus_id, org_id) references office.shadow_campuses (id, org_id),
      constraint sync_state_room_is_known
        check (room in ('inbox', 'working', 'records', 'library', 'legacy', 'confidential')),
      constraint sync_state_once_for_a_room unique (campus_id, room)
    );
  `);

  for (const table of ['arrivals', 'documents', 'versions', 'sync_state']) {
    await knex.raw('select ??.protect_table(?::regclass)', [SCHEMA, `${SCHEMA}.${table}`]);
  }
  await knex.raw('select ??.append_only(?::regclass)', [SCHEMA, `${SCHEMA}.versions`]);
  // Nothing here is ever deleted by the API: an arrival is filed or removed by name, a paper is marked.
  await knex.raw('grant select, insert, update on ??.arrivals, ??.documents, ??.sync_state to ??', [
    SCHEMA,
    SCHEMA,
    SCHEMA,
    LOGIN.app,
  ]);
  await knex.raw('grant select, insert on ??.versions to ??', [SCHEMA, LOGIN.app]);
}

export async function down(knex: Knex): Promise<void> {
  await knex.raw(`
    drop table office.sync_state;
    drop table office.versions;
    alter table office.arrivals drop constraint arrivals_document;
    drop table office.documents;
    drop table office.arrivals;
    alter table office.matters drop constraint matters_id_business_id_unique;
  `);
}
