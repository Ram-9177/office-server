import type { Knex } from 'knex';
import { LOGIN, SCHEMA } from '../knex';

/**
 * Power Automate and closing notes (Batch 17, Sri, 5 December, 19:52).
 *
 * `office.connections` takes a third kind, `flow`: the address of a Power Automate flow, pasted by the
 * admin and kept sealed like a key (it holds the flow's own secret signature). The app hands the flow a
 * mail to send from the office's mailbox, with the clean PDF attached.
 *
 * `office.edit_notes`: the note a person leaves when they finish working on a paper they opened, so the
 * next person knows what was done. One note closes one editing session; it only grows.
 */
export async function up(knex: Knex): Promise<void> {
  await knex.raw(`
    alter table office.connections drop constraint connections_kind;
    alter table office.connections add constraint connections_kind check (kind in ('microsoft', 'ai', 'flow'));
    create table office.edit_notes (
      id uuid primary key default gen_random_uuid(),
      org_id uuid not null,
      campus_id uuid not null,
      session_id uuid not null,
      document_id uuid not null,
      user_id uuid not null,
      note text not null,
      closed_at timestamptz not null,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      constraint edit_notes_id_org_id_unique unique (id, org_id),
      constraint edit_notes_one_per_session unique (org_id, session_id),
      constraint edit_notes_campus_of_the_organisation
        foreign key (campus_id, org_id) references office.shadow_campuses (id, org_id),
      constraint edit_notes_session foreign key (session_id, org_id) references office.edit_sessions (id, org_id),
      constraint edit_notes_document foreign key (document_id, org_id) references office.documents (id, org_id),
      constraint edit_notes_say_something check (btrim(note) <> '' and length(note) <= 1000)
    );
  `);
  await knex.raw('select ??.protect_table(?::regclass)', [SCHEMA, `${SCHEMA}.edit_notes`]);
  await knex.raw('select ??.append_only(?::regclass)', [SCHEMA, `${SCHEMA}.edit_notes`]);
  await knex.raw('grant select, insert on ??.edit_notes to ??', [SCHEMA, LOGIN.app]);
}

export async function down(knex: Knex): Promise<void> {
  await knex.raw(`
    drop table office.edit_notes;
    alter table office.connections drop constraint connections_kind;
    alter table office.connections add constraint connections_kind check (kind in ('microsoft', 'ai'));
  `);
}
