/**
 * Everything about passes, and only that (build guide §2 and §3.1).
 * Nothing outside this folder reads the `Authorization` line or the pass itself.
 */
export { DEV_KEY_FILES, makeDevKeys } from './dev-keys';
export { mintPass, type MintFor, type MintOptions } from './mint';
export {
  checkPass,
  type CampusScope,
  type CheckedPass,
  type PassSettings,
  type PassUser,
  type RefusedBecause,
} from './pass';
export { loadPublicKey } from './public-key';
export { passUser, requirePass, type RequirePassOptions } from './require-pass';
