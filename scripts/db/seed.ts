import { loadDbLocalSettings } from '../../src/config';
import { connectAsAdmin } from '../../src/db/knex';
import { SEEDS } from '../../src/db/seeds';
import { seedDatabase } from '../../src/db/setup';
import { explain, loadEnv, run } from './lib/run';

/** `npm run db:seed` — loads the made-up data into the practice database. Never in production. */
async function main(): Promise<void> {
  loadEnv();
  const settings = loadDbLocalSettings(process.env);
  const admin = connectAsAdmin(settings);
  try {
    await seedDatabase(admin);
    console.log(
      `Loaded the made-up data into "${settings.name}": ${SEEDS.map((seed) => seed.name).join(', ')}.`,
    );
  } catch (err) {
    throw new Error(explain(err, settings));
  } finally {
    await admin.destroy();
  }
}

run(main);
