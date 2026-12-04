import { randomBytes } from 'node:crypto';

/** The three logins of the practice database. Each gets its own password, written by `db:up`. */
export const PASSWORD_NAMES = [
  'DB_APP_PASSWORD',
  'DB_ADMIN_PASSWORD',
  'DB_SUPERUSER_PASSWORD',
] as const;

/** 48 letters and digits from the operating system's random source. Safe to write in a `.env` line. */
export function generatePassword(): string {
  return randomBytes(24).toString('hex');
}

const HEADER = [
  '# Written by "npm run db:up" for this machine only. It never goes into Git.',
  '# The passwords below belong to the practice database on this machine and to nothing else.',
  '# To change a setting, change its line here. What each name means is in .env.example.',
  '',
  'NODE_ENV=',
  'PORT=',
  '',
  'DB_HOST=127.0.0.1',
  'DB_PORT=5432',
  'DB_NAME=office_dev',
  'DB_TEST_NAME=office_test',
  '',
];

export interface FilledEnvFile {
  /** The whole text of `.env` after filling. */
  text: string;
  /** The names that were given a new value. Names only: a value is never reported. */
  added: string[];
}

/**
 * Gives the text of `.env` with a password for every login that has none.
 * A value that is already there is never changed. With no file at all, a whole new one is written.
 */
export function fillEnvFile(
  existing: string | undefined,
  makePassword: () => string,
): FilledEnvFile {
  const lines = existing === undefined ? [...HEADER] : existing.replace(/\n$/, '').split('\n');
  const added: string[] = [];

  for (const name of PASSWORD_NAMES) {
    // The line of this name, written plainly or the shell way with "export" in front.
    const line = new RegExp(`^\\s*(?:export\\s+)?${name}\\s*=(.*)$`);
    const at = lines.findIndex((each) => line.test(each));
    const value = at === -1 ? '' : (line.exec(lines[at] ?? '')?.[1] ?? '').trim();
    // A pair of empty quotes is an empty value too.
    if (value !== '' && value !== '""' && value !== "''") continue;

    const filled = `${name}=${makePassword()}`;
    if (at === -1) {
      lines.push(filled);
    } else {
      lines[at] = filled;
    }
    added.push(name);
  }

  return { text: `${lines.join('\n')}\n`, added };
}
