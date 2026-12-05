import { connectAsAdmin } from '../../src/db/knex';
import { loadConfig, loadDbAdminSettings } from '../../src/config';
import { fillYear } from './year-data';
import { loadEnv, run } from '../db/lib/run';

/**
 * `npm run load:year` — fills the practice database with about a year of a busy office, to measure the
 * API on real amounts (batch 14): 20,000 papers with their words, and 6,000 register lines, all made up,
 * in the Head Office. Refused in production. `npm run db:reset` takes it all away again.
 */
async function main(): Promise<void> {
  loadEnv();
  if (loadConfig(process.env).nodeEnv === 'production') {
    throw new Error('load:year writes made-up papers. It never runs in production.');
  }
  const db = connectAsAdmin(loadDbAdminSettings(process.env));
  const papers = Number(process.argv[process.argv.indexOf('--papers') + 1]) || 20_000;
  try {
    await db.transaction((trx) => fillYear(trx, papers));
    console.log(`A year is in: ${papers} papers with their words, and 6,000 register lines.`);
  } finally {
    await db.destroy();
  }
}

run(main);
