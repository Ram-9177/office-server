import { afterEach, describe, expect, it, vi } from 'vitest';
import { connectAsAdmin, connectAsApp } from '../../src/db/knex';
import { Secret } from '../../src/secret';
import { refusal, rows, testSettings } from './support';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('the two connections', () => {
  it('say who they are in the list of connections PostgreSQL keeps', async () => {
    const settings = testSettings();
    const app = connectAsApp({ ...settings, name: settings.testName });
    const admin = connectAsAdmin({ ...settings, name: settings.testName });
    try {
      expect(await rows(app, `select current_setting('application_name') as label`)).toEqual([
        { label: 'office-server' },
      ]);
      expect(await rows(admin, `select current_setting('application_name') as label`)).toEqual([
        { label: 'office-migrations' },
      ]);
    } finally {
      await app.destroy();
      await admin.destroy();
    }
  });

  it('a wrong password is refused, and the refusal is told once: by whoever asked, never also by Knex', async () => {
    const printed: unknown[] = [];
    for (const method of ['log', 'warn', 'error'] as const) {
      vi.spyOn(console, method).mockImplementation(
        (...args: unknown[]) => void printed.push(...args),
      );
    }
    const settings = testSettings();
    const wrong = connectAsApp({
      ...settings,
      name: settings.testName,
      appPassword: new Secret('not-the-password'),
    });

    const message = await refusal(() => wrong.raw('select 1'));
    await wrong.destroy();

    expect(message).toMatch(/password authentication failed/);
    expect(message).not.toContain('not-the-password');
    expect(printed).toEqual([]);
  });

  it('a database that is not there is refused in the same way', async () => {
    const printed: unknown[] = [];
    for (const method of ['log', 'warn', 'error'] as const) {
      vi.spyOn(console, method).mockImplementation(
        (...args: unknown[]) => void printed.push(...args),
      );
    }
    const settings = testSettings();
    const nowhere = connectAsAdmin({ ...settings, name: 'office_no_such_database' });

    const message = await refusal(() => nowhere.raw('select 1'));
    await nowhere.destroy();

    expect(message).not.toBe('');
    expect(printed).toEqual([]);
  });
});
