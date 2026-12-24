import type { RouteDefinition } from '../http/route';
import { AI_ROUTES } from './ai';
import { BUSINESS_ROUTES } from './businesses';
import { CHANGE_ROUTES } from './changes';
import { CONNECTION_ROUTES } from './connections';
import { DOCUMENT_ROUTES } from './documents';
import { HISTORY_ROUTES } from './history';
import { FILE_HISTORY_ROUTES } from './file-history';
import { EDITOR_ROUTES } from './editor';
import { PREVIEW_ROUTES } from './preview';
import { OUTGOING_ROUTES } from './outgoing';
import { FIT_ROUTES } from './fit';
import { VOICE_ROUTES } from './voice';
import { AGENT_ROUTES } from './agent';
import { SETTINGS_ROUTES } from './settings';
import { MAIL_ACCOUNT_ROUTES } from './mail-accounts';
import { PAPER_AI_ROUTES } from './paper-ai';
import { EDITING_ROUTES } from './editing';
import { TODAY_ROUTES } from './today';
import { INBOX_ROUTES } from './inbox';
import { lists } from './lists';
import { LEGACY_ROUTES } from './legacy';
import { LOGIN_ROUTES } from './logins';
import { MAIL_ROUTES } from './mail';
import { MCP_ROUTES } from './mcp';
import { MATTER_ROUTES } from './matters';
import { me } from './me';
import { PEOPLE_ROUTES } from './people';
import { PRINT_ROUTES } from './prints';
import { REGISTER_ROUTES } from './register';
import { ROLE_ROUTES } from './roles';
import { SEARCH_ROUTES } from './search';
import { ASSISTANT_ROUTES } from './assistant';
import { SYNC_ROUTES } from './sync';
import { WORKING_ROUTES } from './working';

/**
 * Every route of the Office, each one a definition: its address, the one permission it asks for, whether
 * it reads or acts, the shape of what it takes, and its work.
 *
 * `buildApp` mounts this list through the one wrapper in `src/http/route.ts`. Nothing else may add a
 * route, so there is no route without a permission check. Each step adds the routes of what it builds.
 */
export const OFFICE_ROUTES: readonly RouteDefinition[] = [
  me,
  lists,
  ...BUSINESS_ROUTES,
  ...CONNECTION_ROUTES,
  ...MATTER_ROUTES,
  ...INBOX_ROUTES,
  ...DOCUMENT_ROUTES,
  ...WORKING_ROUTES,
  ...CHANGE_ROUTES,
  ...FIT_ROUTES,
  ...VOICE_ROUTES,
  ...PRINT_ROUTES,
  ...REGISTER_ROUTES,
  ...MAIL_ROUTES,
  ...MCP_ROUTES,
  ...AI_ROUTES,
  ...SEARCH_ROUTES,
  ...ASSISTANT_ROUTES,
  ...SYNC_ROUTES,
  ...PEOPLE_ROUTES,
  ...ROLE_ROUTES,
  ...LOGIN_ROUTES,
  ...LEGACY_ROUTES,
  ...HISTORY_ROUTES,
  ...FILE_HISTORY_ROUTES,
  ...PREVIEW_ROUTES,
  ...EDITOR_ROUTES,
  ...OUTGOING_ROUTES,
  ...AGENT_ROUTES,
  ...SETTINGS_ROUTES,
  ...MAIL_ACCOUNT_ROUTES,
  ...PAPER_AI_ROUTES,
  ...EDITING_ROUTES,
  ...TODAY_ROUTES,
];
