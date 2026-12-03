/**
 * Who may do what, and where (build guide §3.3).
 *
 * Everything about permissions lives in this folder, behind the few functions exported here, so that
 * it can be replaced later, by the platform's own, without touching a route.
 */
export {
  CatalogueError,
  defineCatalogue,
  OFFICE_CATALOGUE,
  type Catalogue,
  type CatalogueSource,
  type Permission,
} from './catalogue';
export {
  accessOf,
  REACH_LIMITED,
  type Access,
  type Grant,
  type HeldRole,
  type Place,
  type Reach,
} from './access';
export { liveGrants, refusalAtTheGate } from './grants';
export { refuseOwnWork } from './separation';
