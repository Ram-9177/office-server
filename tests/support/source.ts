import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

/** The folder of the server's own code. */
export const SRC = path.resolve(__dirname, '../../src');

/** Every file under a folder, each with its full path. */
export function filesUnder(folder: string): string[] {
  return readdirSync(folder).flatMap((name) => {
    const full = path.join(folder, name);
    return statSync(full).isDirectory() ? filesUnder(full) : [full];
  });
}

/** A file's path from `src`, written the same way on every machine: `db/scope.ts`. */
export function fromSrc(file: string): string {
  return path.relative(SRC, file).split(path.sep).join('/');
}

/** The files of the server's own code whose text matches, as paths from `src`, in order. */
export function sourceFilesWith(pattern: RegExp): string[] {
  return filesUnder(SRC)
    .filter((file) => pattern.test(readFileSync(file, 'utf8')))
    .map(fromSrc)
    .sort();
}
