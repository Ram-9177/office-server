import type { Knex } from 'knex';
import type { Clock } from './clock';
import { setScope } from './db/scope';
import { runSyncTick } from './services/sync';
import type { Vault, Vaults } from './vault';

/**
 * The heartbeat (Batch 17): once a minute the server looks at Microsoft for itself, so a save in Word
 * shows in the app within about a minute without anyone pressing a button. Each beat does what
 * `POST /sync/tick` does, for the one office this server serves, then the jobs that read and summarise
 * new versions (`afterBeat`).
 *
 * It is safe to run twice: every step locks its cursor row and skips what it already holds, so two
 * servers, or a beat that overlaps a person pressing "Look", keep each save once. A beat that is still
 * running when the next one is due is not doubled: the next one waits its turn. After the server was
 * off, the first beat catches up from the cursor Microsoft gave last time.
 *
 * This is the only file that runs a timer.
 */
export interface TickDeps {
  db: Knex;
  vaults: Vaults;
  clock: Clock;
  /** The office this server serves, once it is set up. */
  office: () => Promise<{ orgId: string; campusId: string } | undefined>;
  /** More work for each beat, inside its own transaction: reading texts, summaries. */
  afterBeat?: (
    tx: Knex.Transaction,
    office: { orgId: string; campusId: string },
    at: Date,
    vault: Vault,
  ) => Promise<void>;
  /** Told about a failed beat: the error only. By default, the console. */
  report?: (err: unknown) => void;
  everyMs?: number;
}

export async function beat(deps: TickDeps): Promise<boolean> {
  const office = await deps.office();
  if (office === undefined) return false;
  const vault = deps.vaults.of(office);
  const at = deps.clock.now();
  const inScope = (work: (tx: Knex.Transaction) => Promise<unknown>) =>
    deps.db.transaction(async (tx) => {
      await setScope(tx, {
        orgId: office.orgId,
        campusId: office.campusId,
        campusScope: 'SINGLE',
        allowedCampuses: [],
      });
      await work(tx);
    });
  // Each half runs whatever happened to the other (21 Dec 2026): when Microsoft cannot be reached, the
  // texts, summaries and mail of the rest of the beat still go on; then every failure is told.
  const failed: unknown[] = [];
  // The heartbeat acts for the office as a whole: every Business's folder code is known to it.
  await inScope((tx) => runSyncTick(tx, vault, office, at, { may: () => true })).catch((err) =>
    failed.push(err),
  );
  if (deps.afterBeat !== undefined) {
    await inScope((tx) => deps.afterBeat!(tx, office, at, vault)).catch((err) => failed.push(err));
  }
  if (failed.length === 1) throw failed[0];
  if (failed.length > 1) throw new Error(failed.map(messageOf).join('; then '));
  return true;
}

export function startTick(deps: TickDeps): { stop(): void } {
  const report =
    deps.report ?? ((err: unknown) => console.error('The heartbeat failed:', messageOf(err)));
  let running = false;
  const run = async (): Promise<void> => {
    if (running) return;
    running = true;
    try {
      await beat(deps);
    } catch (err) {
      report(err);
    } finally {
      running = false;
    }
  };
  const timer = setInterval(() => void run(), deps.everyMs ?? 60_000);
  timer.unref();
  void run();
  return { stop: () => clearInterval(timer) };
}

/** A failure's message only: never a key, a pass or a file. */
function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : 'an unknown error';
}
