import type { Knex } from 'knex';
import { LOGIN, SCHEMA } from '../knex';

/**
 * The read-only copies of people and structure (Nihal's build guide §3.2).
 *
 * Organisations, campuses, departments and people belong to the platform. Office keeps a copy of what it
 * needs. A seed file fills it while Office is built; the platform fills it once Office joins UOS.
 * Office code only reads these three tables, so the app login gets SELECT and nothing else.
 *
 * A organisation has no table of its own: it is the `org_id` on every row.
 * The database itself refuses a department or a person whose campus belongs to another organisation,
 * so a copy can never mix two organisations.
 */
const CAMPUSES = 'shadow_campuses';
const DEPARTMENTS = 'shadow_departments';
const USERS = 'shadow_users';

function stamps(knex: Knex, table: Knex.CreateTableBuilder): void {
  table.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
  table.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
}

export async function up(knex: Knex): Promise<void> {
  // A schema builder of Knex remembers every statement it was given, so each table gets a new one.
  const office = () => knex.schema.withSchema(SCHEMA);

  await office().createTable(CAMPUSES, (table) => {
    table.uuid('id').primary();
    table.uuid('org_id').notNullable();
    table.text('name').notNullable();
    stamps(knex, table);
    table.unique(['org_id', 'name']);
    // So that a department or a person can point at a campus and its organisation together.
    table.unique(['id', 'org_id']);
    table.check(`btrim(name) <> ''`, [], 'shadow_campuses_name_not_blank');
  });

  await office().createTable(DEPARTMENTS, (table) => {
    table.uuid('id').primary();
    table.uuid('org_id').notNullable();
    table.uuid('campus_id').notNullable();
    table.text('name').notNullable();
    stamps(knex, table);
    table.unique(['campus_id', 'name']);
    table.unique(['id', 'org_id']);
    table
      .foreign(['campus_id', 'org_id'])
      .references(['id', 'org_id'])
      .inTable(`${SCHEMA}.${CAMPUSES}`);
    table.check(`btrim(name) <> ''`, [], 'shadow_departments_name_not_blank');
  });

  await office().createTable(USERS, (table) => {
    table.uuid('id').primary();
    table.uuid('org_id').notNullable();
    table.uuid('campus_id').notNullable();
    // Empty for someone outside every department: a vendor, a guest.
    table.uuid('department_id');
    table.text('display_name').notNullable();
    stamps(knex, table);
    table
      .foreign(['campus_id', 'org_id'])
      .references(['id', 'org_id'])
      .inTable(`${SCHEMA}.${CAMPUSES}`);
    table
      .foreign(['department_id', 'org_id'])
      .references(['id', 'org_id'])
      .inTable(`${SCHEMA}.${DEPARTMENTS}`);
    table.index(['org_id', 'campus_id']);
    table.check(`btrim(display_name) <> ''`, [], 'shadow_users_display_name_not_blank');
  });

  for (const table of [CAMPUSES, DEPARTMENTS, USERS]) {
    await knex.raw('grant select on ??.?? to ??', [SCHEMA, table, LOGIN.app]);
  }
}

export async function down(knex: Knex): Promise<void> {
  const office = () => knex.schema.withSchema(SCHEMA);
  await office().dropTable(USERS);
  await office().dropTable(DEPARTMENTS);
  await office().dropTable(CAMPUSES);
}
