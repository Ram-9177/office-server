import { loadDbAdminSettings } from '../../src/config';
import { connectAsAdmin } from '../../src/db/knex';
import { migrateToLatest } from '../../src/db/setup';
import { explain, loadEnv, run } from './lib/run';

/** `npm run db:migrate` — runs every migration that has not run yet, as `office_admin`. */
async function main(): Promise<void> {
  loadEnv();
  const settings = loadDbAdminSettings(process.env);
  const admin = connectAsAdmin(settings);
  try {
    const ran = await migrateToLatest(admin);
    console.log(
      ran.length === 0
        ? `"${settings.name}" is up to date. Nothing to run.`
        : [
            `Ran ${ran.length} migration${ran.length === 1 ? '' : 's'} on "${settings.name}":`,
            ...ran.map((name) => `  - ${name}`),
          ].join('\n'),
    );
  } catch (err) {
    throw new Error(explain(err, settings));
  } finally {
    await admin.destroy();
  }
}

run(main);
