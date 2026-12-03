import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ENV_NAMES } from '../src/config';

const root = path.resolve(__dirname, '..');

function exampleLines(): string[] {
  return readFileSync(path.join(root, '.env.example'), 'utf8')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '' && !line.startsWith('#'));
}

describe('.env.example', () => {
  it('lists names and no values', () => {
    for (const line of exampleLines()) {
      expect(line).toMatch(/^[A-Z][A-Z0-9_]*=$/);
    }
  });

  it('lists exactly the names the config reads', () => {
    const names = exampleLines().map((line) => line.slice(0, -1));

    expect(names.sort()).toEqual([...ENV_NAMES].sort());
  });
});

describe('.env', () => {
  it('is ignored by Git, and .env.example is not', () => {
    const ignored = (file: string) =>
      spawnSync('git', ['check-ignore', '-q', file], { cwd: root }).status === 0;

    expect(ignored('.env')).toBe(true);
    expect(ignored('.env.local')).toBe(true);
    expect(ignored('.env.example')).toBe(false);
  });

  it('is not tracked', () => {
    const tracked = execFileSync('git', ['ls-files', '.env', '.env.local'], { cwd: root });

    expect(tracked.toString().trim()).toBe('');
  });
});
