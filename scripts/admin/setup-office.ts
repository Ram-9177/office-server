import { readFileSync, writeFileSync } from 'node:fs';
import { connectAsAdmin } from '../../src/db/knex';
import { loadDbAdminSettings } from '../../src/config';
import { OFFICE_FILE, setUpOffice } from '../../src/setup/office';
import { loadEnv, run } from '../db/lib/run';

/**
 * `npm run office:setup -- --file deploy/office.json`
 *
 * Writes the real office, its people and the first admin (see `deploy/office.example.json`), with the
 * admin login of the database. Ids missing from the file are made and written back into it, so a second
 * run finds the same people. Prints the first admin's password once; it must be changed at first sign-in.
 * Then put the printed OFFICE_ORG_ID and OFFICE_CAMPUS_ID into the server's .env.
 */
function option(name: string): string | undefined {
  const at = process.argv.indexOf(`--${name}`);
  return at === -1 ? undefined : process.argv[at + 1];
}

async function main(): Promise<void> {
  loadEnv();
  const file = option('file');
  if (file === undefined)
    throw new Error('Name the office file: npm run office:setup -- --file deploy/office.json');
  const parsed = OFFICE_FILE.safeParse(JSON.parse(readFileSync(file, 'utf8')));
  if (!parsed.success) {
    throw new Error(
      `The office file is not right:\n${parsed.error.issues.map((i) => `- ${i.path.join('.')}: ${i.message}`).join('\n')}`,
    );
  }
  const db = connectAsAdmin(loadDbAdminSettings(process.env));
  try {
    const done = await db.transaction((trx) => setUpOffice(trx, parsed.data, new Date()));
    const written = {
      ...parsed.data,
      organisation: { ...parsed.data.organisation, id: done.orgId },
      office: { ...parsed.data.office, id: done.campusId },
      people: parsed.data.people.map((each, i) => ({ ...each, id: done.people[i]?.id })),
    };
    writeFileSync(file, `${JSON.stringify(written, null, 2)}\n`);
    console.log(`The office is set up, with ${done.people.length} people.`);
    console.log(
      `Put these in the server's .env:\n  OFFICE_ORG_ID=${done.orgId}\n  OFFICE_CAMPUS_ID=${done.campusId}`,
    );
    if (done.firstLogin !== undefined) {
      console.log(
        `\nThe first admin signs in as "${done.firstLogin.login}" with this password, once, and then chooses their own:\n  ${done.firstLogin.password}\n(It is not stored anywhere and will not be shown again.)`,
      );
    } else {
      console.log('The first admin already has a login: nothing was changed there.');
    }
  } finally {
    await db.destroy();
  }
}

run(main);
