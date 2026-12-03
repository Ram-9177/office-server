import type { RouteDefinition } from '../http/route';
import { me } from './me';

/**
 * Every route of Office, each one a definition: its address, the one permission it asks for, whether it
 * reads or acts, the shape of what it takes, and its work.
 *
 * `buildApp` mounts this list through the one wrapper in `src/http/route.ts`. Nothing else may add a
 * route, so there is no route without a permission check. Each step adds the routes of what it builds.
 */
export const OFFICE_ROUTES: readonly RouteDefinition[] = [me];
