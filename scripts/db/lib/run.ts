import path from 'node:path';
import dotenv from 'dotenv';

/** The top folder of office-server, wherever a command is run from. */
export const ROOT = path.resolve(__dirname, '../../..');

/** Reads this machine's `.env`. A name that is already set in the environment stays as it is. */
export function loadEnv(): void {
  dotenv.config({ path: path.join(ROOT, '.env'), quiet: true });
}

/** PostgreSQL's five-letter code for an error, or Node's code for a failed connection. */
export function codeOf(err: unknown): string {
  if (typeof err !== 'object' || err === null) return '';
  const own = (err as { code?: unknown }).code;
  if (typeof own === 'string') return own;
  // A connection that fails on every address comes back as a bundle of errors.
  const inner = (err as { errors?: unknown }).errors;
  return Array.isArray(inner) && inner.length > 0 ? codeOf(inner[0]) : '';
}

/** What went wrong, in a sentence a person can act on. It never repeats a setting's value. */
export function explain(
  err: unknown,
  where: { host: string; port: number; name?: string },
): string {
  switch (codeOf(err)) {
    case 'ECONNREFUSED':
    case 'ENOTFOUND':
    case 'ETIMEDOUT':
      return `No database answers at ${where.host}:${where.port}. Start it with: npm run db:up`;
    case '28P01':
      return (
        `The database at ${where.host}:${where.port} does not accept the password in .env. ` +
        'Run "npm run db:up" again: it sets the passwords of the practice database to the ones in .env.'
      );
    case '3D000':
      return `The database "${where.name ?? ''}" does not exist yet. Make it with: npm run db:up`;
    case '28000':
    case '42501':
      return `The database refused this login: ${messageOf(err)}`;
    default:
      return messageOf(err);
  }
}

function messageOf(err: unknown): string {
  if (err instanceof Error && err.message !== '') return err.message;
  return codeOf(err) || String(err);
}

/** Runs a command. If it fails, the reason goes to the screen in plain words and the command ends with 1. */
export function run(main: () => Promise<void>): void {
  main().catch((err: unknown) => {
    console.error(messageOf(err));
    process.exitCode = 1;
  });
}
