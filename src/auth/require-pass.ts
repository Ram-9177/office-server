import type { Request, RequestHandler } from 'express';
import type { Clock } from '../clock';
import {
  checkPass,
  type CheckedPass,
  type PassSettings,
  type PassUser,
  type RefusedBecause,
} from './pass';

declare module 'express-serve-static-core' {
  interface Request {
    /** Who is calling. Set by the pass check, and only by it. Read it with `passUser(req)`. */
    user?: PassUser;
  }
}

export interface RequirePassOptions extends PassSettings {
  /** Where "now" comes from when the pass's dates are checked. */
  clock: Clock;
  /** Told why a pass was refused: the reason, never the pass. For whoever keeps watch, and for the tests. */
  onRefused?: (because: RefusedBecause) => void;
}

/**
 * The one answer to every pass that is missing, expired or wrong. It is the same in every case,
 * so that nobody learns from it which check failed (build guide §3.1).
 */
const NOT_SIGNED_IN = { error: 'Please sign in again.', code: 'NOT_SIGNED_IN' };

/** Takes the pass out of the line `Authorization: Bearer <pass>`. The pass is read from nowhere else. */
function passOnTheLine(
  line: string | undefined,
): { ok: true; pass: string } | { ok: false; because: RefusedBecause } {
  const [word, ...rest] = (line ?? '').trim().split(/\s+/);
  if (word?.toLowerCase() !== 'bearer' || rest.length === 0)
    return { ok: false, because: 'missing' };
  const [pass] = rest;
  if (rest.length > 1 || pass === undefined) return { ok: false, because: 'malformed' };
  return { ok: true, pass };
}

/**
 * The pass check. Put it before every route that needs a pass, which is every route but `GET /health`.
 * A good pass: the checked fields go on `req.user` and the call goes on.
 * Anything else: 401, the same answer every time.
 */
export function requirePass(options: RequirePassOptions): RequestHandler {
  return (req, res, next) => {
    const line = passOnTheLine(req.headers.authorization);
    const checked: CheckedPass = line.ok
      ? checkPass(line.pass, options, options.clock.now())
      : line;
    if (!checked.ok) {
      options.onRefused?.(checked.because);
      res.status(401).set('WWW-Authenticate', 'Bearer').json(NOT_SIGNED_IN);
      return;
    }
    req.user = checked.user;
    next();
  };
}

/**
 * Who is calling, for a route behind the pass check.
 * It throws if the check did not run, so a route that was wired up without it fails loudly, not open.
 */
export function passUser(req: Request): PassUser {
  if (req.user === undefined) {
    throw new Error(
      'This route was reached without the pass check. Every route but GET /health needs it.',
    );
  }
  return req.user;
}
