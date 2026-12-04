import type { Knex } from 'knex';
import { LOGIN, SCHEMA } from '../knex';

/**
 * Paper: printed copies with a code, and signed/received scans brought back onto them (batch 7).
 *
 * `office.prints`: every time a stamped copy is printed for signature or dispatch. Each print gets
 * a random opaque `code` (no document id, Business, or revision inside it). The generated PDF with a
 * QR code on every page is kept in the vault, never here. It only grows.
 *
 * `office.print_scans`: each signed or received scan attached back onto the print (and stamped copy)
 * it belongs to, with whether anything was changed by hand. It only grows.
 */
export async function up(knex: Knex): Promise<void> {
  await knex.raw(`
    create table office.prints (
      id uuid primary key default gen_random_uuid(),
      org_id uuid not null,
      campus_id uuid not null,
      document_id uuid not null,
      revision_id uuid not null,
      code text not null,
      page_count integer not null,
      ref_no text,
      vault_item_id text not null,
      file_name text not null,
      fingerprint text not null,
      size bigint not null,
      printed_by uuid not null,
      printed_at timestamptz not null,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      constraint prints_id_org_id_unique unique (id, org_id),
      constraint prints_campus_of_the_organisation
        foreign key (campus_id, org_id) references office.shadow_campuses (id, org_id),
      constraint prints_document
        foreign key (document_id, org_id) references office.documents (id, org_id),
      constraint prints_revision
        foreign key (revision_id, org_id) references office.revisions (id, org_id),
      constraint prints_code_once unique (campus_id, code),
      constraint prints_code_is_opaque check (code ~ '^[A-Za-z0-9_-]{12,64}$'),
      constraint prints_page_count_is_real check (page_count >= 1),
      constraint prints_file_name_not_blank check (btrim(file_name) <> ''),
      constraint prints_size_is_real check (size > 0),
      constraint prints_fingerprint_is_sha256 check (fingerprint ~ '^[0-9a-f]{64}$')
    );
    create index prints_of_a_revision on office.prints (org_id, revision_id, printed_at desc);
    create index prints_of_a_document on office.prints (org_id, document_id, printed_at desc);
  `);

  await knex.raw(`
    create table office.print_scans (
      id uuid primary key default gen_random_uuid(),
      org_id uuid not null,
      campus_id uuid not null,
      print_id uuid not null,
      revision_id uuid not null,
      document_id uuid not null,
      arrival_id uuid,
      hand_changes boolean not null default false,
      note text,
      vault_item_id text not null,
      file_name text not null,
      fingerprint text not null,
      size bigint not null,
      scanned_by uuid not null,
      scanned_at timestamptz not null,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      constraint print_scans_id_org_id_unique unique (id, org_id),
      constraint print_scans_campus_of_the_organisation
        foreign key (campus_id, org_id) references office.shadow_campuses (id, org_id),
      constraint print_scans_print
        foreign key (print_id, org_id) references office.prints (id, org_id),
      constraint print_scans_revision
        foreign key (revision_id, org_id) references office.revisions (id, org_id),
      constraint print_scans_document
        foreign key (document_id, org_id) references office.documents (id, org_id),
      constraint print_scans_arrival
        foreign key (arrival_id, org_id) references office.arrivals (id, org_id),
      constraint print_scans_fingerprint_once unique (campus_id, fingerprint),
      constraint print_scans_file_name_not_blank check (btrim(file_name) <> ''),
      constraint print_scans_size_is_real check (size > 0),
      constraint print_scans_fingerprint_is_sha256 check (fingerprint ~ '^[0-9a-f]{64}$')
    );
    create index print_scans_of_a_print on office.print_scans (org_id, print_id, scanned_at desc);
    create index print_scans_of_a_revision on office.print_scans (org_id, revision_id, scanned_at desc);
    create index print_scans_of_a_document on office.print_scans (org_id, document_id, scanned_at desc);
  `);

  for (const table of ['prints', 'print_scans']) {
    await knex.raw('select ??.protect_table(?::regclass)', [SCHEMA, `${SCHEMA}.${table}`]);
    await knex.raw('select ??.append_only(?::regclass)', [SCHEMA, `${SCHEMA}.${table}`]);
  }
  await knex.raw('grant select, insert on ??.prints, ??.print_scans to ??', [
    SCHEMA,
    SCHEMA,
    LOGIN.app,
  ]);
}

export async function down(knex: Knex): Promise<void> {
  await knex.raw(`
    drop table office.print_scans;
    drop table office.prints;
  `);
}
