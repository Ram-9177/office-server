import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { MIGRATIONS } from '../../src/db/migrations';

const root = path.resolve(__dirname, '../..');
const folder = path.join(root, 'src/db/migrations');
const files = readdirSync(folder)
  .filter((file) => file.endsWith('.ts') && file !== 'index.ts')
  .map((file) => file.replace(/\.ts$/, ''))
  .sort();

describe('the list of migrations', () => {
  it('names every file in the folder, so none can be forgotten', () => {
    expect(MIGRATIONS.map((migration) => migration.name).sort()).toEqual(files);
  });

  it('runs them in the order of their names: a date, a time, then what it does', () => {
    const names = MIGRATIONS.map((migration) => migration.name);

    expect(names).toEqual([...names].sort());
    expect(new Set(names).size).toBe(names.length);
    for (const name of names) {
      expect(name).toMatch(/^\d{14}_[a-z0-9_]+$/);
    }
  });

  it('gives every migration a way up and a way down', () => {
    for (const migration of MIGRATIONS) {
      expect(typeof migration.up).toBe('function');
      expect(typeof migration.down).toBe('function');
    }
  });
});

describe('a migration that is already on development', () => {
  // Nihal's guide §7: never edit or delete a migration that has run. What is on `development` has run.
  const git = (...args: string[]) => spawnSync('git', args, { cwd: root, encoding: 'utf8' });
  const refs = ['origin/development', 'development'].filter(
    (ref) => git('rev-parse', '--verify', '-q', ref).status === 0,
  );

  it('can be compared: this copy knows the development branch', () => {
    expect(
      refs,
      'This copy has no development branch to compare the migrations with. Fetch it: git fetch origin development',
    ).not.toEqual([]);
  });

  it('is never changed and never removed: a fix is a new migration', () => {
    const changed: string[] = [];
    for (const ref of refs) {
      const listed = git('ls-tree', '-r', '--name-only', ref, '--', 'src/db/migrations').stdout;
      for (const file of listed
        .split('\n')
        .filter((name) => name.endsWith('.ts') && !name.endsWith('/index.ts'))) {
        const merged = git('show', `${ref}:${file}`).stdout;
        let here = '';
        try {
          here = readFileSync(path.join(root, file), 'utf8');
        } catch {
          here = '(removed)';
        }
        if (here !== merged) changed.push(`${file} differs from ${ref}`);
      }
    }

    expect(changed).toEqual([]);
  });
});
