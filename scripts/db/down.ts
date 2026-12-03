import {
  dockerHoldsDb,
  hasDocker,
  machineCluster,
  stopDocker,
  stopMachinePostgres,
} from './lib/machine';
import { loadEnv, run } from './lib/run';

/**
 * `npm run db:down` — stops the practice database. The data stays for the next `db:up`.
 * `npm run db:down -- --wipe` also throws Docker's data away, for a clean start.
 */
// Every command is run the same way, as a promise. This one has nothing to wait for.
// eslint-disable-next-line @typescript-eslint/require-await
async function main(): Promise<void> {
  loadEnv();
  const wipe = process.argv.includes('--wipe');

  if (hasDocker() && dockerHoldsDb()) {
    const stopped = stopDocker(wipe);
    if (!stopped.ok) throw new Error(`Docker could not stop the database: ${stopped.why}`);
    console.log(
      wipe
        ? 'The practice database is stopped and its data is thrown away.'
        : 'The practice database is stopped. Its data is kept.',
    );
    return;
  }

  const cluster = machineCluster();
  if (cluster?.running === true) {
    if (wipe) {
      throw new Error(
        "--wipe throws away the data Docker keeps. This database is the machine's own PostgreSQL: " +
          'use "npm run db:reset" to empty the practice database.',
      );
    }
    const stopped = stopMachinePostgres(cluster);
    if (!stopped.ok)
      throw new Error(`This machine's PostgreSQL could not be stopped: ${stopped.why}`);
    console.log("This machine's own PostgreSQL is stopped. Its data is kept.");
    return;
  }

  console.log('No practice database is running. Nothing to stop.');
}

run(main);
