/** What `db:up` found on this machine before starting anything. */
export interface StartFacts {
  /** A database already answers on the host and port of `.env`. */
  portOpen: boolean;
  /** The `docker compose` command is there. */
  hasDocker: boolean;
  /** This machine has a PostgreSQL of its own that this user may start (a cloud session). */
  hasMachinePostgres: boolean;
}

export type StartWay = 'docker' | 'machine';

export interface StartPlan {
  /** The ways to try, in order. The first that works is used. Empty: nothing needs starting. */
  tries: StartWay[];
  /** Set when there is nothing to try and nothing is running: what the person should do. */
  problem?: string;
}

/**
 * Decides how `db:up` gets a database. Docker comes first, as Nihal's build guide says.
 * The machine's own PostgreSQL is the second way, for a cloud session where Docker cannot
 * start or cannot download its image (question 15 in docs/README.md).
 */
export function planStart(facts: StartFacts): StartPlan {
  if (facts.portOpen) {
    return { tries: [] };
  }
  const tries: StartWay[] = [];
  if (facts.hasDocker) tries.push('docker');
  if (facts.hasMachinePostgres) tries.push('machine');
  if (tries.length === 0) {
    return {
      tries,
      problem:
        'No database is running, and there is nothing here to start one with. ' +
        'Install Docker Desktop, start it, and run "npm run db:up" again.',
    };
  }
  return { tries };
}
