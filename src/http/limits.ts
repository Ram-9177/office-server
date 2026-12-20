import type { Request, RequestHandler } from 'express';

/**
 * How often one caller may knock (Batch 21, Sri's check, point 11: "rate-limit login, signup and
 * expensive API calls").
 *
 * Counted in the server's memory, in windows of time: one server serves this office, so memory is
 * enough, and a restart only forgives. Three counts:
 * - signing in and the first-visit setup, per network address (the caller has no pass yet);
 * - every call, per person;
 * - the costly calls (the AI, voice, making a PDF or a download, a mail), per person.
 * Past the count, the answer is 429 with a sentence and when to try again.
 */
export interface Limit {
  /** The most calls in one window. */
  most: number;
  /** The window, in seconds. */
  seconds: number;
}

export interface Limits {
  signIn: Limit;
  everyCall: Limit;
  costly: Limit;
}

export const USUAL_LIMITS: Limits = {
  signIn: { most: 20, seconds: 600 },
  everyCall: { most: 600, seconds: 60 },
  costly: { most: 40, seconds: 60 },
};

/** The calls that cost money or a lot of the server's time. */
export const COSTLY =
  /\/(ask|improve|ai-rewrite|fit-plan|fit-look|pdf|download|mail|print|hear|suggest-tags|draft-note|find|editable|written|draft|drafts)(\/|$|\?)|^\/ai\/|^\/voice\/|\/compare\/ask/;

export function limiter(
  name: string,
  limit: Limit,
  keyOf: (req: Request) => string | null,
  now: () => number = Date.now,
  /**
   * Count only the calls that were refused (a wrong password, a wrong form). A whole office signs in
   * from one internet address, so a good sign-in must not use up the address's tries (UAT, 20 Dec
   * 2026: the 11th person signing in at training would have waited 10 minutes). A login's own five
   * wrong tries are counted apart, by the sign-in itself.
   */
  failuresOnly = false,
): RequestHandler {
  const counts = new Map<string, { start: number; count: number }>();
  let swept = now();
  return (req, res, next) => {
    const key = keyOf(req);
    if (key === null) {
      next();
      return;
    }
    const at = now();
    const windowMs = limit.seconds * 1000;
    // Old windows are let go now and then, so the memory stays small.
    if (at - swept > windowMs) {
      for (const [k, v] of counts) if (at - v.start >= windowMs) counts.delete(k);
      swept = at;
    }
    const seen = counts.get(key);
    const mine = seen === undefined || at - seen.start >= windowMs ? { start: at, count: 0 } : seen;
    counts.set(key, mine);
    if (failuresOnly) {
      if (mine.count < limit.most) {
        res.on('finish', () => {
          if (res.statusCode >= 400 && res.statusCode !== 429) mine.count += 1;
        });
        next();
        return;
      }
    } else {
      mine.count += 1;
    }
    if (mine.count > limit.most || (failuresOnly && mine.count >= limit.most)) {
      const wait = Math.max(1, Math.ceil((mine.start + windowMs - at) / 1000));
      res
        .status(429)
        .set('Retry-After', String(wait))
        .json({
          error:
            name === 'sign-in'
              ? `Too many tries from this place. Wait ${Math.ceil(wait / 60)} minutes, then try again.`
              : `Too many requests in a short time. Wait ${wait} seconds, then try again.`,
          code: 'TOO_MANY',
        });
      return;
    }
    next();
  };
}

/** How many proxies stand in front: OFFICE_PROXIES (0 to 3), else 1 in production and 0 on a laptop. */
export function proxiesFrom(given: string | undefined, nodeEnv: string): number {
  const n = given === undefined || given.trim() === '' ? NaN : Number(given);
  if (Number.isInteger(n) && n >= 0 && n <= 3) return n;
  return nodeEnv === 'production' ? 1 : 0;
}
