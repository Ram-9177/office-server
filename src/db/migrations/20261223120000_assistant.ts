import type { Knex } from 'knex';
import { LOGIN, SCHEMA } from '../knex';

/**
 * The Assistant (Sri, 23 Dec 2026: "they use full Claude here only, instead of the Claude app"): one
 * person's own chats with the office's AI, with follow-ups, any topic, an office paper or a file added.
 *
 * A chat is its owner's alone: nobody else reads it, the admin included; the admin sees only what the
 * office's AI cost in a month. A file added to a chat keeps only the words read from it (as the words
 * of a paper are kept for search), never the file itself. A chat is put away, never deleted: the
 * history keeps that it was, not what was said.
 */
export async function up(knex: Knex): Promise<void> {
  await knex.raw(`
    create table office.assistant_chats (
      id uuid primary key default gen_random_uuid(),
      org_id uuid not null,
      campus_id uuid not null,
      user_id uuid not null,
      title text not null,
      last_at timestamptz not null default now(),
      put_away_at timestamptz,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      constraint assistant_chats_id_org_id_unique unique (id, org_id),
      constraint assistant_chats_campus_of_the_organisation
        foreign key (campus_id, org_id) references office.shadow_campuses (id, org_id),
      constraint assistant_chats_title_is_short check (char_length(title) between 1 and 120)
    );
    create index assistant_chats_of_a_person
      on office.assistant_chats (campus_id, user_id, last_at desc) where put_away_at is null;

    create table office.assistant_files (
      id uuid primary key default gen_random_uuid(),
      org_id uuid not null,
      campus_id uuid not null,
      user_id uuid not null,
      name text not null,
      kind text not null,
      state text not null,
      words text not null default '',
      chars integer not null default 0,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      constraint assistant_files_id_org_id_unique unique (id, org_id),
      constraint assistant_files_campus_of_the_organisation
        foreign key (campus_id, org_id) references office.shadow_campuses (id, org_id),
      constraint assistant_files_name_is_short check (char_length(name) between 1 and 200),
      constraint assistant_files_state check (state in ('read', 'no_words'))
    );

    create table office.assistant_messages (
      id uuid primary key default gen_random_uuid(),
      -- The order of a chat, whatever the clock says: a question, then its answer, then the next.
      n bigint generated always as identity,
      org_id uuid not null,
      campus_id uuid not null,
      chat_id uuid not null,
      user_id uuid not null,
      speaker text not null,
      text text not null,
      added jsonb not null default '[]',
      model text,
      level text,
      input_tokens integer,
      output_tokens integer,
      cost_paise integer not null default 0,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      constraint assistant_messages_id_org_id_unique unique (id, org_id),
      constraint assistant_messages_campus_of_the_organisation
        foreign key (campus_id, org_id) references office.shadow_campuses (id, org_id),
      constraint assistant_messages_chat
        foreign key (chat_id, org_id) references office.assistant_chats (id, org_id),
      constraint assistant_messages_speaker check (speaker in ('person', 'assistant')),
      constraint assistant_messages_cost_is_real check (cost_paise >= 0)
    );
    create index assistant_messages_of_a_chat on office.assistant_messages (chat_id, n);
    create index assistant_messages_cost_by_month on office.assistant_messages (campus_id, created_at)
      where cost_paise > 0;
  `);
  for (const table of ['assistant_chats', 'assistant_files', 'assistant_messages']) {
    await knex.raw('select ??.protect_table(?::regclass)', [SCHEMA, `${SCHEMA}.${table}`]);
  }
  await knex.raw('grant select, insert, update on ??.assistant_chats to ??', [SCHEMA, LOGIN.app]);
  await knex.raw('grant select, insert on ??.assistant_files to ??', [SCHEMA, LOGIN.app]);
  await knex.raw('grant select, insert on ??.assistant_messages to ??', [SCHEMA, LOGIN.app]);
}

export async function down(knex: Knex): Promise<void> {
  await knex.raw(
    'drop table office.assistant_messages; drop table office.assistant_files; drop table office.assistant_chats',
  );
}
