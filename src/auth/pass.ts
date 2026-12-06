import type { KeyObject } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { z } from 'zod';

/**
 * The pass: the short, signed note UOS gives the browser when a person opens Office (build guide §3.1).
 * Office never signs anyone in. It only checks the pass, with the platform's public key.
 */

export type CampusScope = 'SINGLE' | 'PARTIAL' | 'ALL';

/** Who is calling: the checked fields of a good pass. This is all the rest of the code ever sees of it. */
export interface PassUser {
  /** The person (`sub`). */
  userId: string;
  /** The organisation (`org_id`). */
  orgId: string;
  /** The campus the person is working in now (`campus_id`). */
  campusId: string;
  /** One campus, several named campuses, or every campus of the organisation. */
  campusScope: CampusScope;
  /** The campuses a PARTIAL pass names. Empty for the other two scopes. */
  allowedCampuses: string[];
  /** When the pass was made, in seconds (`iat`): a pass made before the person signed out is refused. */
  issuedAt?: number;
}

/**
 * Why a pass was refused. This is for whoever keeps watch over the server, and for the tests.
 * The caller is never told: every refusal looks the same from outside.
 */
export type RefusedBecause =
  | 'missing'
  | 'malformed'
  | 'algorithm'
  | 'signature'
  | 'expired'
  | 'not-yet-valid'
  | 'claims'
  | 'module'
  | 'token-type';

export type CheckedPass = { ok: true; user: PassUser } | { ok: false; because: RefusedBecause };

/** What the pass is checked against. */
export interface PassSettings {
  /** The platform's public key. Office never has the private one. */
  publicKey: KeyObject;
  /** Office's own module id. A pass for another module is refused. */
  moduleId: string;
}

/** The only algorithm a pass may be signed with. Anything else, `none` included, is refused. */
const ALGORITHM = 'RS256';
/** The only kind of pass Office takes. */
const TOKEN_TYPE = 'scoped';
/** A real pass is a few hundred characters. Anything this long is not one, and is not worth checking. */
const LONGEST_PASS = 8192;

const claimsSchema = z.object({
  sub: z.uuid(),
  org_id: z.uuid(),
  campus_id: z.uuid(),
  campus_scope: z.enum(['SINGLE', 'PARTIAL', 'ALL']),
  allowed_campuses: z.array(z.uuid()).optional(),
  module_id: z.string().min(1),
  token_type: z.string().min(1),
  iat: z.number().int(),
  exp: z.number().int(),
});

const refused = (because: RefusedBecause): CheckedPass => ({ ok: false, because });

/**
 * Checks one pass, at one moment. In this order: its shape, its algorithm, its signature and its dates,
 * its fields, then that it is meant for Office and is the right kind.
 */
export function checkPass(pass: string, settings: PassSettings, now: Date): CheckedPass {
  if (pass.length > LONGEST_PASS) return refused('malformed');

  // Read the header before anything is trusted, only to refuse a wrong algorithm by name.
  const unverified = jwt.decode(pass, { complete: true });
  if (unverified === null || typeof unverified.payload === 'string') return refused('malformed');
  if (unverified.header.alg !== ALGORITHM) return refused('algorithm');

  let payload: unknown;
  try {
    payload = jwt.verify(pass, settings.publicKey, {
      algorithms: [ALGORITHM],
      // The time is Office's clock, not the computer's, so a test can move it.
      clockTimestamp: Math.floor(now.getTime() / 1000),
    });
  } catch (err) {
    if (err instanceof jwt.TokenExpiredError) return refused('expired');
    if (err instanceof jwt.NotBeforeError) return refused('not-yet-valid');
    return refused('signature');
  }

  const parsed = claimsSchema.safeParse(payload);
  if (!parsed.success) return refused('claims');
  const claims = parsed.data;
  if (claims.module_id !== settings.moduleId) return refused('module');
  if (claims.token_type !== TOKEN_TYPE) return refused('token-type');

  // A pass for several campuses must name them, and the campus it is working in must be one of them.
  const allowed = claims.campus_scope === 'PARTIAL' ? (claims.allowed_campuses ?? []) : [];
  if (claims.campus_scope === 'PARTIAL' && !allowed.includes(claims.campus_id))
    return refused('claims');

  return {
    ok: true,
    user: {
      userId: claims.sub,
      orgId: claims.org_id,
      campusId: claims.campus_id,
      campusScope: claims.campus_scope,
      allowedCampuses: allowed,
      issuedAt: claims.iat,
    },
  };
}
