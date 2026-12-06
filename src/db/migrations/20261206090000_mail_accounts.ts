import type { Knex } from 'knex';
import { LOGIN, SCHEMA } from '../knex';

/**
 * Mail under one umbrella (Batch 18, Sri, 6 December: "for one centrally we keep one Microsoft
 * primary; if they have others they will add, so that all are under one umbrella").
 *
 * `office.mail_accounts`: Microsoft accounts the admin adds beside the primary one (the `microsoft`
 * connection), for a Business with a Microsoft 365 of its own. Each holds only what reading mail needs:
 * the tenant id, the app's client id and its secret, sealed like every key.
 *
 * `office.mailboxes` gains the account it lives in (none = the primary account), the Business whose
 * mail it is (none = the office's), where each of its folders was read up to, and its last error.
 * `office.mail_messages` gains the Business, so only people of that Business, and the Chairman, read it.
 */
export async function up(knex: Knex): Promise<void> {
  await knex.raw(`
    create table office.mail_accounts (
      id uuid primary key default gen_random_uuid(),
      org_id uuid not null,
      campus_id uuid not null,
      name text not null,
      tenant_id text not null,
      client_id text not null,
      secret_sealed text,
      secret_hint text,
      secret_set_at timestamptz,
      enabled boolean not null default false,
      checked_at timestamptz,
      check_ok boolean,
      check_message text,
      updated_by uuid,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      constraint mail_accounts_id_org_id_unique unique (id, org_id),
      constraint mail_accounts_campus_of_the_organisation
        foreign key (campus_id, org_id) references office.shadow_campuses (id, org_id),
      constraint mail_accounts_name_once unique (campus_id, name),
      constraint mail_accounts_tenant_once unique (campus_id, tenant_id),
      constraint mail_accounts_name_is_short check (char_length(name) between 2 and 80)
    );
    alter table office.mailboxes
      add column account_id uuid,
      add column business_id uuid,
      add column cursors jsonb not null default '{}'::jsonb,
      add column last_error text,
      add constraint mailboxes_account foreign key (account_id, org_id)
        references office.mail_accounts (id, org_id),
      add constraint mailboxes_business foreign key (business_id, org_id)
        references office.businesses (id, org_id);
    alter table office.mail_messages
      add column business_id uuid,
      add constraint mail_messages_business foreign key (business_id, org_id)
        references office.businesses (id, org_id);
    create index mail_messages_of_a_business on office.mail_messages (business_id)
      where business_id is not null;
  `);
  await knex.raw('select ??.protect_table(?::regclass)', [SCHEMA, `${SCHEMA}.mail_accounts`]);
  await knex.raw('grant select, insert, update on ??.mail_accounts to ??', [SCHEMA, LOGIN.app]);
}

export async function down(knex: Knex): Promise<void> {
  await knex.raw(`
    alter table office.mail_messages drop column business_id;
    alter table office.mailboxes
      drop column account_id, drop column business_id, drop column cursors, drop column last_error;
    drop table office.mail_accounts;
  `);
}
