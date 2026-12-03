import type { KeyObject } from 'node:crypto';
import autocannon from 'autocannon';
import type { Knex } from 'knex';
import { mintPass } from '../../src/auth';
import { inScope } from '../../src/db/scope';

/**
 * The load harness (build guide §6.4): many made-up people call one route at the same time, each with
 * a pass of their own, and the median and the 95th percentile of the answers' times are written down.
 * autocannon makes the calls. It runs against a practice server only: it gives roles to people nobody
 * has heard of, with the admin login.
 */
export interface LoadPlace {
  orgId: string;
  campusId: string;
}

/** The made-up people of a run: ids that no seeded person has. */
export const loadUsers = (count: number): string[] =>
  Array.from(
    { length: count },
    (_, at) => `0c1d0000-0000-4000-8000-${(at + 1).toString(16).padStart(12, '0')}`,
  );

/** Gives each person of the run one role in the campus. Run again, it adds nothing. */
export async function giveLoadRoles(
  admin: Knex,
  place: LoadPlace,
  users: readonly string[],
  role: string,
): Promise<void> {
  await inScope(admin, { ...place, campusScope: 'SINGLE', allowedCampuses: [] }, async (tx) => {
    const roles = () => tx.withSchema('office').table('user_roles');
    const held = await roles()
      .whereIn('user_id', [...users])
      .select<{ user_id: string }[]>('user_id');
    const have = new Set(held.map((row) => row.user_id));
    const missing = users
      .filter((user) => !have.has(user))
      .map((user) => ({ org_id: place.orgId, campus_id: place.campusId, user_id: user, role }));
    for (let at = 0; at < missing.length; at += 500) {
      await roles().insert(missing.slice(at, at + 500));
    }
  });
}

/** A pass for each person of the run, signed with the practice key. */
export const mintPasses = (
  privateKey: KeyObject,
  place: LoadPlace,
  users: readonly string[],
  options: { moduleId: string; now: Date },
): string[] =>
  users.map((userId) => mintPass(privateKey, { userId, ...place, campusScope: 'SINGLE' }, options));

/** The time under which the given share of the calls were answered, by the nearest rank. */
export function percentile(times: readonly number[], share: number): number {
  if (times.length === 0) throw new Error('No call was timed.');
  const sorted = [...times].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil(share * sorted.length) - 1)] ?? 0;
}

export interface LoadResult {
  users: number;
  calls: number;
  /** Calls that were not answered with a 2xx, or not answered at all. */
  failed: number;
  medianMs: number;
  p95Ms: number;
  seconds: number;
}

/**
 * Every person calls the route `rounds` times, `atATime` calls at once.
 * A call that fails is counted, never hidden: a fast refusal must not pass for a fast answer.
 */
export function runLoad(options: {
  url: string;
  path: string;
  passes: readonly string[];
  rounds?: number;
  atATime?: number;
}): Promise<LoadResult> {
  const { passes } = options;
  const times: number[] = [];
  let refused = 0;
  let next = 0;

  return new Promise((resolve, reject) => {
    const run = autocannon(
      {
        url: options.url,
        connections: Math.min(options.atATime ?? 100, passes.length),
        amount: passes.length * (options.rounds ?? 1),
        requests: [
          {
            method: 'GET',
            path: options.path,
            // Each call goes out as the next person in turn.
            setupRequest: (request) => {
              const pass = passes[next % passes.length] ?? '';
              next += 1;
              return {
                ...request,
                headers: { ...request.headers, authorization: `Bearer ${pass}` },
              };
            },
          },
        ],
      },
      (err, result) => {
        if (err !== null && err !== undefined) {
          reject(err instanceof Error ? err : new Error(String(err)));
          return;
        }
        const unanswered = result.errors + result.timeouts;
        resolve({
          users: passes.length,
          calls: times.length + unanswered,
          failed: refused + unanswered,
          medianMs: percentile(times, 0.5),
          p95Ms: percentile(times, 0.95),
          seconds: result.duration,
        });
      },
    );
    run.on('response', (_client, status, _bytes, ms) => {
      times.push(ms);
      if (status < 200 || status > 299) refused += 1;
    });
  });
}
