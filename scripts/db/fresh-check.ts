import { randomBytes } from 'node:crypto';
import { loadDbLocalSettings } from '../../src/config';
import { connectAsAdmin, SCHEMA } from '../../src/db/knex';
import { MIGRATIONS } from '../../src/db/migrations';
import { migrateToLatest, seedDatabase } from '../../src/db/setup';
import { connectAsSuperuser, letSearchUseItsIndex, prepareDatabase } from './lib/bootstrap';
import { explain, loadEnv, run } from './lib/run';

/**
 * `npm run check:fresh-db` — part of `npm run check`.
 *
 * Makes a brand-new, empty database, runs every migration on it from zero, loads the made-up data,
 * looks at what is there, and throws the database away. It proves that the migrations need nothing
 * that was left behind by an earlier run.
 */
async function main(): Promise<void> {
  loadEnv();
  const settings = loadDbLocalSettings(process.env);
  const name = `${settings.name}_fresh_${randomBytes(4).toString('hex')}`;
  const root = connectAsSuperuser(settings);
  try {
    await prepareDatabase(root, name);
    await letSearchUseItsIndex(settings, name);
    const admin = connectAsAdmin({ ...settings, name });
    try {
      const ran = await migrateToLatest(admin);
      await seedDatabase(admin);

      const elsewhere = await admin.raw<{ rows: { place: string }[] }>(
        `select n.nspname || '.' || c.relname as place
           from pg_class c join pg_namespace n on n.oid = c.relnamespace
          where n.nspname <> 'information_schema' and n.nspname !~ '^pg_' and n.nspname <> ?`,
        [SCHEMA],
      );
      const tables = await admin.raw<{ rows: { n: string }[] }>(
        `select count(*) as n from pg_class c join pg_namespace n on n.oid = c.relnamespace
          where n.nspname = ? and c.relkind = 'r'`,
        [SCHEMA],
      );

      const expected = MIGRATIONS.map((migration) => migration.name);
      if (JSON.stringify(ran) !== JSON.stringify(expected)) {
        throw new Error(
          `On a brand-new database these migrations ran: ${ran.join(', ') || 'none'}. Expected: ${expected.join(', ')}.`,
        );
      }
      if (elsewhere.rows.length > 0) {
        throw new Error(
          `Something was made outside the office schema: ${elsewhere.rows.map((row) => row.place).join(', ')}.`,
        );
      }
      console.log(
        `Every migration ran on a brand-new empty database: ${ran.length} migrations, ` +
          `${String(tables.rows[0]?.n ?? 0)} tables, all in "${SCHEMA}", and the made-up data loaded.`,
      );
    } finally {
      await admin.destroy();
    }
  } catch (err) {
    throw new Error(explain(err, settings));
  } finally {
    // The brand-new database goes away again, whatever happened.
    await root.raw('drop database if exists ?? with (force)', [name]).catch(() => undefined);
    await root.destroy();
  }
}

run(main);
