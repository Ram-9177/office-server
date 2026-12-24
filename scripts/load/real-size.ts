import { connectAsAdmin } from '../../src/db/knex';
import { loadConfig, loadDbAdminSettings } from '../../src/config';
import { fillRealSize } from './real-size-data';
import { loadEnv, run } from '../db/lib/run';

/**
 * `npm run load:real` — fills the practice database with the office at its real size (Batch 37): 80,000
 * made-up papers, each with a version and its words, to prove that search answers well within 15
 * seconds. `--papers <n>` changes the number. Refused in production. `npm run db:reset` takes it away.
 */
async function main(): Promise<void> {
  loadEnv();
  if (loadConfig(process.env).nodeEnv === 'production') {
    throw new Error('load:real writes made-up papers. It never runs in production.');
  }
  const db = connectAsAdmin(loadDbAdminSettings(process.env));
  const papers = Number(process.argv[process.argv.indexOf('--papers') + 1]) || 80_000;
  try {
    await db.transaction((trx) => fillRealSize(trx, papers));
    console.log(
      `The office at its real size is in: ${papers} papers, each with a version and its words.`,
    );
  } finally {
    await db.destroy();
  }
}

run(main);
