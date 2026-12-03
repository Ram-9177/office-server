import dotenv from 'dotenv';
import { describe, expect, it } from 'vitest';
import { fillEnvFile, generatePassword, PASSWORD_NAMES } from '../../scripts/db/lib/env-file';

/** A stand-in for the random generator, so the test can tell the three passwords apart. */
function counter(): () => string {
  let n = 0;
  return () => `generated-${++n}`;
}

describe('db:up writes .env when there is none', () => {
  const { text, added } = fillEnvFile(undefined, counter());
  const values = dotenv.parse(text);

  it('with a password for each of the three logins, all different', () => {
    expect(PASSWORD_NAMES).toEqual([
      'DB_APP_PASSWORD',
      'DB_ADMIN_PASSWORD',
      'DB_SUPERUSER_PASSWORD',
    ]);
    expect(PASSWORD_NAMES.map((name) => values[name])).toEqual([
      'generated-1',
      'generated-2',
      'generated-3',
    ]);
    expect(added).toEqual([...PASSWORD_NAMES]);
  });

  it('with the practice database on this machine', () => {
    expect(values.DB_HOST).toBe('127.0.0.1');
    expect(values.DB_PORT).toBe('5432');
    expect(values.DB_NAME).toBe('office_dev');
    expect(values.DB_TEST_NAME).toBe('office_test');
  });

  it('and says in the file that it is for this machine only and never goes into Git', () => {
    expect(text).toMatch(/this machine only/i);
    expect(text).toMatch(/never.*Git/i);
    expect(text.endsWith('\n')).toBe(true);
  });
});

describe('db:up fills what is missing in a .env that is there', () => {
  it('fills the empty passwords of a copied .env.example, in place', () => {
    const copied =
      '# my notes\nNODE_ENV=\nPORT=4000\nDB_APP_PASSWORD=\nDB_ADMIN_PASSWORD=\nDB_SUPERUSER_PASSWORD=\n';

    const { text, added } = fillEnvFile(copied, counter());

    expect(text).toBe(
      '# my notes\nNODE_ENV=\nPORT=4000\nDB_APP_PASSWORD=generated-1\nDB_ADMIN_PASSWORD=generated-2\nDB_SUPERUSER_PASSWORD=generated-3\n',
    );
    expect(added).toEqual([...PASSWORD_NAMES]);
  });

  it('adds a password whose name is not in the file at all', () => {
    const { text, added } = fillEnvFile('PORT=4000\nDB_APP_PASSWORD=mine\n', counter());
    const values = dotenv.parse(text);

    expect(values.PORT).toBe('4000');
    expect(values.DB_APP_PASSWORD).toBe('mine');
    expect(values.DB_ADMIN_PASSWORD).toBe('generated-1');
    expect(values.DB_SUPERUSER_PASSWORD).toBe('generated-2');
    expect(added).toEqual(['DB_ADMIN_PASSWORD', 'DB_SUPERUSER_PASSWORD']);
  });

  it('never changes a value that is there', () => {
    const mine =
      'DB_APP_PASSWORD=a\nDB_ADMIN_PASSWORD=b\nDB_SUPERUSER_PASSWORD=c\nDB_NAME=my_office\n';

    const { text, added } = fillEnvFile(mine, counter());

    expect(text).toBe(mine);
    expect(added).toEqual([]);
  });

  it('knows a value written the shell way, with "export" in front, and leaves it alone', () => {
    const mine =
      'export DB_APP_PASSWORD=a\nexport DB_ADMIN_PASSWORD=b\nexport DB_SUPERUSER_PASSWORD=c\n';

    expect(fillEnvFile(mine, counter())).toEqual({ text: mine, added: [] });
  });

  it('fills a password that is only a pair of empty quotes', () => {
    const { text, added } = fillEnvFile(
      'DB_APP_PASSWORD=""\nDB_ADMIN_PASSWORD=\'\'\nDB_SUPERUSER_PASSWORD=c\n',
      counter(),
    );

    expect(dotenv.parse(text)).toMatchObject({
      DB_APP_PASSWORD: 'generated-1',
      DB_ADMIN_PASSWORD: 'generated-2',
      DB_SUPERUSER_PASSWORD: 'c',
    });
    expect(added).toEqual(['DB_APP_PASSWORD', 'DB_ADMIN_PASSWORD']);
  });

  it('keeps a file without a last line break whole', () => {
    const { text } = fillEnvFile('PORT=4000', counter());

    expect(dotenv.parse(text).PORT).toBe('4000');
    expect(dotenv.parse(text).DB_APP_PASSWORD).toBe('generated-1');
  });

  it('gives the same file back when run again', () => {
    const first = fillEnvFile(undefined, counter()).text;

    expect(fillEnvFile(first, counter())).toEqual({ text: first, added: [] });
  });
});

describe('a generated password', () => {
  it('is long, different every time, and safe to write in a .env line', () => {
    const a = generatePassword();
    const b = generatePassword();

    expect(a).toMatch(/^[0-9a-f]{48}$/);
    expect(b).not.toBe(a);
  });
});
