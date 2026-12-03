import { loadDbLocalSettings } from '../../src/config';
import { connectAsAdmin } from '../../src/db/knex';
import { MIGRATIONS } from '../../src/db/migrations';
import { PERSON } from '../../src/db/seeds/people-and-structure';
import { resetDatabase } from '../../src/db/setup';
import { explain, loadEnv, run } from './lib/run';

/**
 * `npm run db:reset` — empties the practice database, runs every migration from zero and loads the
 * made-up data: the same state every time. Never in production.
 */
async function main(): Promise<void> {
  loadEnv();
  const settings = loadDbLocalSettings(process.env);
  const admin = connectAsAdmin(settings);
  try {
    await resetDatabase(admin);
    console.log(
      `"${settings.name}" is reset: ${MIGRATIONS.length} migrations from zero, and the made-up data ` +
        `(${Object.keys(PERSON).length} people).`,
    );
  } catch (err) {
    throw new Error(explain(err, settings));
  } finally {
    await admin.destroy();
  }
}

run(main);
