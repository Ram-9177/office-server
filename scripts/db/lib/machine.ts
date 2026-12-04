import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { connect } from 'node:net';
import type { Secret } from '../../../src/secret';
import { ROOT } from './run';

/** How a start went: it worked, or why it did not, in one line. */
export type Outcome = { ok: true } | { ok: false; why: string };

function lastLine(text: string): string {
  const lines = text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '');
  return (lines[lines.length - 1] ?? 'it gave no reason').slice(0, 240);
}

function command(
  name: string,
  args: string[],
  input?: string,
): { ok: boolean; out: string; err: string } {
  const result = spawnSync(name, args, { cwd: ROOT, encoding: 'utf8', input, env: process.env });
  return {
    ok: result.status === 0,
    out: result.stdout ?? '',
    err: result.stderr ?? String(result.error ?? ''),
  };
}

// ------------------------------------------------------------------ is anything listening?

/** True when something accepts a connection on the host and port. */
export function portOpen(host: string, port: number, waitMs = 1000): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ host, port });
    const finish = (open: boolean) => {
      socket.destroy();
      resolve(open);
    };
    socket.setTimeout(waitMs, () => finish(false));
    socket.once('connect', () => finish(true));
    socket.once('error', () => finish(false));
  });
}

/** Waits until the port answers, for at most `seconds`. */
export async function waitForPort(host: string, port: number, seconds: number): Promise<boolean> {
  const until = Date.now() + seconds * 1000;
  while (Date.now() < until) {
    if (await portOpen(host, port)) return true;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  return false;
}

// ------------------------------------------------------------------ Docker (the laptop's way)

export function hasDocker(): boolean {
  return command('docker', ['compose', 'version']).ok;
}

/** Starts the `db` service of docker-compose.yml and waits until it is healthy. */
export function startDocker(): Outcome {
  const started = command('docker', ['compose', 'up', '--detach', '--wait', 'db']);
  return started.ok ? { ok: true } : { ok: false, why: lastLine(started.err) };
}

/** True when Docker holds a container for the `db` service, running or stopped. */
export function dockerHoldsDb(): boolean {
  const listed = command('docker', ['compose', 'ps', '--all', '--quiet', 'db']);
  return listed.ok && listed.out.trim() !== '';
}

/** Stops and removes the container. With `wipe`, the volume with the data goes too. */
export function stopDocker(wipe: boolean): Outcome {
  const stopped = command('docker', ['compose', 'down', ...(wipe ? ['--volumes'] : [])]);
  return stopped.ok ? { ok: true } : { ok: false, why: lastLine(stopped.err) };
}

// ------------------------------------------------------------------ the machine's own PostgreSQL (a cloud session)

export interface MachineCluster {
  version: string;
  name: string;
  port: number;
  running: boolean;
}

/**
 * The PostgreSQL 16 this machine has of its own, if this user may start it.
 * That is the case in a cloud session (Linux, as root, PostgreSQL installed from the system's packages).
 * A laptop has none, and uses Docker.
 */
export function machineCluster(): MachineCluster | undefined {
  if (process.platform !== 'linux' || process.getuid?.() !== 0) return undefined;
  const listed = command('pg_lsclusters', ['--no-header']);
  if (!listed.ok) return undefined;
  for (const line of listed.out.split('\n')) {
    const [version, name, port, status] = line.trim().split(/\s+/);
    if (version === '16' && name !== undefined && port !== undefined) {
      return { version, name, port: Number(port), running: status === 'online' };
    }
  }
  return undefined;
}

export function startMachinePostgres(cluster: MachineCluster): Outcome {
  const started = command('pg_ctlcluster', [cluster.version, cluster.name, 'start']);
  return started.ok ? { ok: true } : { ok: false, why: lastLine(started.err || started.out) };
}

export function stopMachinePostgres(cluster: MachineCluster): Outcome {
  const stopped = command('pg_ctlcluster', [cluster.version, cluster.name, 'stop']);
  return stopped.ok ? { ok: true } : { ok: false, why: lastLine(stopped.err || stopped.out) };
}

/**
 * The machine's own PostgreSQL trusts its first login on the machine itself, with no password.
 * This gives that login the password of `.env`, so that everything after it is the same as with Docker.
 * The password goes in through the command's input, never on its command line, where other programs could read it.
 */
export function setMachineSuperuserPassword(password: Secret): Outcome {
  const tag = `p${randomBytes(8).toString('hex')}`;
  const value = password.reveal();
  if (value.includes(`$${tag}$`)) return { ok: false, why: 'the password could not be quoted' };
  const set = command(
    'su',
    ['postgres', '--command', 'psql --no-psqlrc --quiet --set ON_ERROR_STOP=1 --dbname postgres'],
    `alter role postgres password $${tag}$${value}$${tag}$;\n`,
  );
  return set.ok
    ? { ok: true }
    : { ok: false, why: 'PostgreSQL did not take the new password of its first login' };
}
