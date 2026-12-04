import dotenv from 'dotenv';
import { bootstrap } from '../../scripts/db/lib/bootstrap';
import { explain } from '../../scripts/db/lib/run';
import { loadDbLocalSettings } from '../../src/config';
import { connectAsAdmin } from '../../src/db/knex';
import { resetDatabase } from '../../src/db/setup';

/**
 * Runs once, before any test.
 *
 * First the set-up of `db:up` runs again, so the two logins and the two databases are what the code
 * says today. Then the test database is emptied, every migration runs from zero, and the made-up data
 * is loaded. So every run starts from the same state.
 *
 * The name of the test database must end in `_test` and differ from the practice database;
 * `loadDbLocalSettings` refuses anything else, because this wipes it.
 */
export default async function setup(): Promise<void> {
  dotenv.config({ quiet: true });
  const settings = loadDbLocalSettings(process.env);
  try {
    await bootstrap(settings);
  } catch (err) {
    throw new Error(`The tests need the practice database. ${explain(err, settings)}`);
  }

  const admin = connectAsAdmin({ ...settings, name: settings.testName });
  try {
    await resetDatabase(admin);
  } finally {
    await admin.destroy();
  }
}
