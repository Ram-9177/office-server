import type { Knex } from 'knex';
import { LOGIN, SCHEMA } from '../knex';

/**
 * Mail: many mailboxes, each connected by its own owner (batch 9).
 *
 * `office.mailboxes`: connected mailboxes (Microsoft 365, Gmail, IMAP, or stand-in).
 * A mailbox is connected by its owner; Personal folders are never read.
 *
 * `office.mail_messages`: one row per unique Internet-Message-ID per office, listing all mailboxes
 * that hold a copy (`mailbox_ids`), searchable with papers unless hidden by a mailbox owner or
 * restricted to the Chairman's trust (`visibility = 'chairman'`).
 *
 * `office.mail_notices`: raised when a sent mail attaches a working draft that was never marked Final.
 */
export async function up(knex: Knex): Promise<void> {
  await knex.raw(`
    create table office.mailboxes (
      id uuid primary key default gen_random_uuid(),
      org_id uuid not null,
      campus_id uuid not null,
      owner_user_id uuid not null,
      address text not null,
      provider text not null,
      visibility text not null default 'office',
      start_date date not null,
      delta_cursor text,
      active boolean not null default true,
      last_synced_at timestamptz,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      constraint mailboxes_id_org_id_unique unique (id, org_id),
      constraint mailboxes_campus_of_the_organisation
        foreign key (campus_id, org_id) references office.shadow_campuses (id, org_id),
      constraint mailboxes_address_not_blank check (btrim(address) <> ''),
      constraint mailboxes_provider_is_known
        check (provider in ('standin', 'microsoft', 'gmail', 'imap')),
      constraint mailboxes_visibility_is_known
        check (visibility in ('office', 'chairman', 'owner'))
    );
    create unique index mailboxes_address_once_per_office
      on office.mailboxes (campus_id, lower(address));
  `);

  await knex.raw(`
    create table office.mail_messages (
      id uuid primary key default gen_random_uuid(),
      org_id uuid not null,
      campus_id uuid not null,
      internet_message_id text not null,
      subject text not null,
      sender text not null,
      recipients text not null,
      folder text not null,
      sent_at timestamptz not null,
      body_text text not null,
      attachments jsonb not null default '[]',
      mailbox_ids jsonb not null default '[]',
      owner_ids jsonb not null default '[]',
      visibility text not null default 'office',
      hidden_by uuid,
      hidden_at timestamptz,
      filed_document_id uuid,
      tsv tsvector generated always as (
        to_tsvector('english', coalesce(subject, '') || ' ' || coalesce(sender, '') || ' ' || left(coalesce(body_text, ''), 200000))
      ) stored,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      constraint mail_messages_id_org_id_unique unique (id, org_id),
      constraint mail_messages_campus_of_the_organisation
        foreign key (campus_id, org_id) references office.shadow_campuses (id, org_id),
      constraint mail_messages_filed_doc
        foreign key (filed_document_id, org_id) references office.documents (id, org_id),
      constraint mail_messages_visibility_is_known
        check (visibility in ('office', 'chairman', 'owner')),
      constraint mail_messages_not_personal_folder
        check (lower(btrim(folder)) <> 'personal'),
      constraint mail_messages_once_per_office unique (campus_id, internet_message_id)
    );
    create index mail_messages_search_idx on office.mail_messages using gin (tsv);
    create index mail_messages_sent_idx on office.mail_messages (org_id, campus_id, sent_at desc);
  `);

  await knex.raw(`
    create table office.mail_notices (
      id uuid primary key default gen_random_uuid(),
      org_id uuid not null,
      campus_id uuid not null,
      mail_id uuid not null,
      document_id uuid not null,
      kind text not null,
      details text not null,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      constraint mail_notices_id_org_id_unique unique (id, org_id),
      constraint mail_notices_campus_of_the_organisation
        foreign key (campus_id, org_id) references office.shadow_campuses (id, org_id),
      constraint mail_notices_mail
        foreign key (mail_id, org_id) references office.mail_messages (id, org_id),
      constraint mail_notices_document
        foreign key (document_id, org_id) references office.documents (id, org_id),
      constraint mail_notices_kind_is_known check (kind in ('draft_sent_outside'))
    );
  `);

  for (const table of ['mailboxes', 'mail_messages', 'mail_notices']) {
    await knex.raw('select ??.protect_table(?::regclass)', [SCHEMA, `${SCHEMA}.${table}`]);
  }
  await knex.raw('grant select, insert, update on ??.mailboxes, ??.mail_messages to ??', [
    SCHEMA,
    SCHEMA,
    LOGIN.app,
  ]);
  await knex.raw('grant select, insert on ??.mail_notices to ??', [SCHEMA, LOGIN.app]);
}

export async function down(knex: Knex): Promise<void> {
  await knex.raw(`
    drop table office.mail_notices;
    drop table office.mail_messages;
    drop table office.mailboxes;
  `);
}
