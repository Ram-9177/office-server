import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const compose = readFileSync(path.resolve(__dirname, '../../docker-compose.yml'), 'utf8');
const lines = compose.split('\n').filter((line) => !line.trim().startsWith('#'));

describe('docker-compose.yml', () => {
  it('runs PostgreSQL 16, as the build guide says', () => {
    expect(lines.filter((line) => /^\s*image:/.test(line)).map((line) => line.trim())).toEqual([
      'image: postgres:16',
    ]);
  });

  it('holds no password: it takes the one db:up wrote into .env', () => {
    const passwordLines = lines.filter((line) => /PASSWORD/.test(line));

    expect(passwordLines.length).toBeGreaterThan(0);
    for (const line of passwordLines) {
      expect(line).toMatch(/\$\{DB_SUPERUSER_PASSWORD:\?/);
    }
  });

  it('opens the database to this machine only, never to the network around it', () => {
    const published = lines.filter((line) => /^\s*-\s*["']?[^#]*:5432["']?\s*$/.test(line));

    expect(published).toHaveLength(1);
    expect(published[0]).toContain('127.0.0.1:');
  });

  it('keeps the data in a named volume, so stopping the database does not empty it', () => {
    expect(compose).toMatch(/office-db:\/var\/lib\/postgresql\/data/);
  });
});
