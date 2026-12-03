import type { Knex } from 'knex';
import { LOGIN, SCHEMA } from '../knex';

/**
 * The doors to the other teams (workspace rules, "Other teams: only through doors"; proposed to Nihal,
 * Clash 1). What another module holds reaches Office as a read-only copy (`shadow_…`), as a message
 * that comes in, or as a message that goes out. This migration makes the last two, and the log of what
 * a door did not take.
 *
 * `office.inbox`: every message that came in and was taken. The reference its sender gave is unique
 * for that neighbour in a campus, so the same message a second time finds its row and is not handled
 * again. A row is never changed or removed.
 *
 * `office.outbox`: every message Office wants to send. It waits (`carried_at` empty) until it is
 * carried to the neighbour, and it is carried once. The API may add a row and mark it carried. It can
 * change nothing else of it.
 *
 * `office.door_log`: what a door did not take. A message that was refused, with what was wrong in
 * names only and never in values, and a message that came a second time. A row is never changed or
 * removed.
 */
export async function up(knex: Knex): Promise<void> {
  await knex.raw(`
    create table office.inbox (
      id uuid primary key default gen_random_uuid(),
      seq bigint generated always as identity,
      org_id uuid not null,
      campus_id uuid not null,
      neighbour text not null,
      type text not null,
      reference text not null,
      body jsonb not null,
      received_at timestamptz not null,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      constraint inbox_campus_of_the_organisation
        foreign key (campus_id, org_id) references office.shadow_campuses (id, org_id),
      constraint inbox_once unique (org_id, campus_id, neighbour, reference),
      constraint inbox_neighbour_is_a_key check (neighbour ~ '^[a-z][a-z0-9_]*$'),
      constraint inbox_type_is_a_key check (type ~ '^[a-z][a-z0-9_]*$'),
      constraint inbox_reference_is_short check (char_length(reference) between 1 and 200),
      constraint inbox_body_is_an_object check (jsonb_typeof(body) = 'object')
    );
    create index inbox_newest on office.inbox (org_id, campus_id, seq desc);
  `);

  await knex.raw(`
    create table office.outbox (
      id uuid primary key default gen_random_uuid(),
      seq bigint generated always as identity,
      org_id uuid not null,
      campus_id uuid not null,
      business_id uuid,
      neighbour text not null,
      type text not null,
      reference text not null,
      body jsonb not null,
      queued_at timestamptz not null,
      carried_at timestamptz,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      constraint outbox_campus_of_the_organisation
        foreign key (campus_id, org_id) references office.shadow_campuses (id, org_id),
      constraint outbox_once unique (org_id, campus_id, neighbour, reference),
      constraint outbox_neighbour_is_a_key check (neighbour ~ '^[a-z][a-z0-9_]*$'),
      constraint outbox_type_is_a_key check (type ~ '^[a-z][a-z0-9_]*$'),
      constraint outbox_reference_is_short check (char_length(reference) between 1 and 200),
      constraint outbox_body_is_an_object check (jsonb_typeof(body) = 'object')
    );
    create index outbox_waiting on office.outbox (org_id, neighbour, seq) where carried_at is null;
    create index outbox_newest on office.outbox (org_id, campus_id, seq desc);
  `);

  await knex.raw(`
    create table office.door_log (
      id uuid primary key default gen_random_uuid(),
      seq bigint generated always as identity,
      org_id uuid not null,
      campus_id uuid not null,
      neighbour text not null,
      type text not null,
      reference text,
      outcome text not null,
      reason text not null,
      at timestamptz not null,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      constraint door_log_campus_of_the_organisation
        foreign key (campus_id, org_id) references office.shadow_campuses (id, org_id),
      constraint door_log_outcome check (outcome in ('refused', 'repeat')),
      constraint door_log_neighbour_is_a_key check (neighbour ~ '^[a-z][a-z0-9_]*$'),
      constraint door_log_type_is_a_key check (type ~ '^[a-z][a-z0-9_]*$'),
      constraint door_log_reference_is_short check (char_length(reference) <= 200)
    );
    create index door_log_newest on office.door_log (org_id, campus_id, seq desc);
  `);

  for (const table of ['inbox', 'outbox', 'door_log']) {
    await knex.raw('select ??.protect_table(?::regclass)', [SCHEMA, `${SCHEMA}.${table}`]);
  }
  for (const table of ['inbox', 'door_log']) {
    await knex.raw('select ??.append_only(?::regclass)', [SCHEMA, `${SCHEMA}.${table}`]);
  }

  await knex.raw('grant select, insert on ??.inbox, ??.door_log, ??.outbox to ??', [
    SCHEMA,
    SCHEMA,
    SCHEMA,
    LOGIN.app,
  ]);
  // Of a message that waits, the API may only say that it has gone.
  await knex.raw('grant update (carried_at, updated_at) on ??.outbox to ??', [SCHEMA, LOGIN.app]);
}

export async function down(knex: Knex): Promise<void> {
  await knex.raw(`
    drop table office.door_log;
    drop table office.outbox;
    drop table office.inbox;
  `);
}
