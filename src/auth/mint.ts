import type { KeyObject } from 'node:crypto';
import jwt from 'jsonwebtoken';
import type { CampusScope } from './pass';

/**
 * Makes a pass for a made-up person. For development and the tests only.
 *
 * It needs a private key, and production never has one: there the platform signs the passes and Office
 * holds only the public key. When Office joins UOS this file is no longer needed (build guide §3.1).
 */
export interface MintFor {
  userId: string;
  orgId: string;
  campusId: string;
  campusScope: CampusScope;
  /** Named on the pass only when the scope is PARTIAL. */
  allowedCampuses?: readonly string[];
}

export interface MintOptions {
  moduleId: string;
  /** When the pass is issued. */
  now: Date;
  /** How long it lasts. A real pass lasts about fifteen minutes. */
  minutes?: number;
}

export function mintPass(privateKey: KeyObject, person: MintFor, options: MintOptions): string {
  const issued = Math.floor(options.now.getTime() / 1000);
  const claims = {
    sub: person.userId,
    org_id: person.orgId,
    campus_id: person.campusId,
    campus_scope: person.campusScope,
    ...(person.campusScope === 'PARTIAL'
      ? { allowed_campuses: [...(person.allowedCampuses ?? [])] }
      : {}),
    module_id: options.moduleId,
    token_type: 'scoped',
    iat: issued,
    exp: issued + (options.minutes ?? 15) * 60,
  };
  // `iat` is given above, so the library keeps it and adds nothing of its own.
  return jwt.sign(claims, privateKey, { algorithm: 'RS256' });
}
