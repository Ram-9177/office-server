import type { Knex } from 'knex';
import { LOGIN, SCHEMA } from '../knex';

/**
 * Fast reading and the mail log (Batch 17, Sri, 5 December, 21:45).
 *
 * `office.version_texts` keeps, for each version of a Word paper, its paragraphs as the office reads
 * them, its paragraphs as they go out (suggestions nobody accepted left out) and how many suggestions
 * are open. The heartbeat fills them, so reading a paper never waits on OneDrive.
 *
 * `office.mail_sends`: every time a person sends a paper by mail, sent or not, with the key of that one
 * click, so the same click never sends twice. It only grows.
 */
export async function up(knex: Knex): Promise<void> {
  await knex.raw(`
    alter table office.version_texts
      add column paragraphs jsonb,
      add column outside jsonb,
      add column open_changes integer;
    create table office.mail_sends (
      id uuid primary key default gen_random_uuid(),
      org_id uuid not null,
      campus_id uuid not null,
      document_id uuid not null,
      request_key uuid not null,
      to_list text not null,
      receiver text not null,
      subject text not null,
      letterhead text,
      format text not null,
      sent boolean not null,
      message text,
      register_no text,
      sent_by uuid not null,
      role text,
      assignment_id uuid,
      at timestamptz not null,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      constraint mail_sends_id_org_id_unique unique (id, org_id),
      constraint mail_sends_one_per_click unique (org_id, request_key),
      constraint mail_sends_campus_of_the_organisation
        foreign key (campus_id, org_id) references office.shadow_campuses (id, org_id),
      constraint mail_sends_document foreign key (document_id, org_id) references office.documents (id, org_id),
      constraint mail_sends_format check (format in ('pdf', 'docx'))
    );
    create index mail_sends_of_a_paper on office.mail_sends (document_id, at desc);
  `);
  await knex.raw('select ??.protect_table(?::regclass)', [SCHEMA, `${SCHEMA}.mail_sends`]);
  await knex.raw('select ??.append_only(?::regclass)', [SCHEMA, `${SCHEMA}.mail_sends`]);
  await knex.raw('grant select, insert on ??.mail_sends to ??', [SCHEMA, LOGIN.app]);
}

export async function down(knex: Knex): Promise<void> {
  await knex.raw(`
    drop table office.mail_sends;
    alter table office.version_texts
      drop column paragraphs,
      drop column outside,
      drop column open_changes;
  `);
}
