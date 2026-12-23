import type { Knex } from 'knex';
import * as schemaAccess from './20261125130000_schema_access';
import * as shadowCopies from './20261125130100_shadow_copies';
import * as rowLevelSecurity from './20261125140000_row_level_security';
import * as doors from './20261125160000_doors';
import * as rolesHistorySettings from './20261125150000_roles_history_settings';
import * as businessesMatters from './20261203100000_businesses_matters';
import * as inboxDocuments from './20261203110000_inbox_documents';
import * as revisions from './20261203120000_revisions';
import * as registers from './20261203130000_registers';
import * as search from './20261203140000_search';
import * as logins from './20261203150000_logins';
import * as paper from './20261204080000_paper';
import * as changes from './20261204090000_changes';
import * as mail from './20261204100000_mail';
import * as mcp from './20261204110000_mcp';
import * as aiCache from './20261204120000_ai_cache';
import * as oldFiles from './20261204130000_old_files';
import * as searchSpeed from './20261204140000_search_speed';
import * as peopleInTheApp from './20261205090000_people_in_the_app';
import * as setupInTheApp from './20261205120000_setup_in_the_app';
import * as fileHistoryAndTexts from './20261205140000_file_history_and_texts';
import * as letterheadsAndShares from './20261205160000_letterheads_and_shares';
import * as flowAndEditNotes from './20261205180000_flow_and_edit_notes';
import * as readingAndMailLog from './20261205220000_reading_and_mail_log';
import * as mailAccounts from './20261206090000_mail_accounts';
import * as viewsAndVoice from './20261206120000_views_and_voice';
import * as security from './20261206150000_security';
import * as passwordResets from './20261208120000_password_resets';
import * as mobile from './20261208140000_mobile';
import * as firstPasswordExpiry from './20261210110000_first_password_expiry';
import * as noAuthenticator from './20261211120000_no_authenticator';
import * as editorDrafts from './20261216090000_editor_drafts';
import * as searchAtScale from './20261223100000_search_at_scale';
import * as assistant from './20261223120000_assistant';

export interface OfficeMigration {
  /** The file's name without `.ts`: a date, a time, then what it does. Knex records it and runs in this order. */
  name: string;
  up(knex: Knex): Promise<void>;
  down(knex: Knex): Promise<void>;
}

/**
 * Every migration, in the order it runs.
 *
 * They are listed here, by name, and not read from the folder: so they run the same way under ts-node,
 * under the tests and after a build. A test fails if a file in this folder is missing from the list.
 *
 * Only add to the end. A migration that is on `development` has run somewhere: never edit it and never
 * remove it; a fix is a new migration (Nihal's build guide §7). A test checks that too.
 */
export const MIGRATIONS: readonly OfficeMigration[] = [
  { name: '20261125130000_schema_access', ...schemaAccess },
  { name: '20261125130100_shadow_copies', ...shadowCopies },
  { name: '20261125140000_row_level_security', ...rowLevelSecurity },
  { name: '20261125150000_roles_history_settings', ...rolesHistorySettings },
  { name: '20261125160000_doors', ...doors },
  { name: '20261203100000_businesses_matters', ...businessesMatters },
  { name: '20261203110000_inbox_documents', ...inboxDocuments },
  { name: '20261203120000_revisions', ...revisions },
  { name: '20261203130000_registers', ...registers },
  { name: '20261203140000_search', ...search },
  { name: '20261203150000_logins', ...logins },
  { name: '20261204080000_paper', ...paper },
  { name: '20261204090000_changes', ...changes },
  { name: '20261204100000_mail', ...mail },
  { name: '20261204110000_mcp', ...mcp },
  { name: '20261204120000_ai_cache', ...aiCache },
  { name: '20261204130000_old_files', ...oldFiles },
  { name: '20261204140000_search_speed', ...searchSpeed },
  { name: '20261205090000_people_in_the_app', ...peopleInTheApp },
  { name: '20261205120000_setup_in_the_app', ...setupInTheApp },
  { name: '20261205140000_file_history_and_texts', ...fileHistoryAndTexts },
  { name: '20261205160000_letterheads_and_shares', ...letterheadsAndShares },
  { name: '20261205180000_flow_and_edit_notes', ...flowAndEditNotes },
  { name: '20261205220000_reading_and_mail_log', ...readingAndMailLog },
  { name: '20261206090000_mail_accounts', ...mailAccounts },
  { name: '20261206120000_views_and_voice', ...viewsAndVoice },
  { name: '20261206150000_security', ...security },
  { name: '20261208120000_password_resets', ...passwordResets },
  { name: '20261208140000_mobile', ...mobile },
  { name: '20261210110000_first_password_expiry', ...firstPasswordExpiry },
  { name: '20261211120000_no_authenticator', ...noAuthenticator },
  { name: '20261216090000_editor_drafts', ...editorDrafts },
  { name: '20261223100000_search_at_scale', ...searchAtScale },
  { name: '20261223120000_assistant', ...assistant },
];

/** How Knex is given the list above. */
export const migrationSource: Knex.MigrationSource<OfficeMigration> = {
  getMigrations: () => Promise.resolve([...MIGRATIONS]),
  getMigrationName: (migration) => migration.name,
  getMigration: (migration) => Promise.resolve(migration),
};
