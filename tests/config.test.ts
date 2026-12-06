import { inspect } from 'node:util';
import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig, loadDbAdminSettings, loadDbLocalSettings } from '../src/config';

/** What `npm run db:up` writes on a laptop: the passwords, and nothing else is needed. */
const laptop = {
  DB_APP_PASSWORD: 'app-password-of-this-laptop',
  DB_ADMIN_PASSWORD: 'admin-password-of-this-laptop',
  DB_SUPERUSER_PASSWORD: 'superuser-password-of-this-laptop',
};
const production = {
  NODE_ENV: 'production',
  PORT: '8080',
  DB_HOST: 'db.internal',
  DB_PORT: '6432',
  DB_NAME: 'office',
  DB_APP_PASSWORD: 'app-password-of-production',
  AUTH_PUBLIC_KEY_PATH: '/run/secrets/uos-public.pem',
  MODULE_ID: 'office-prod-7',
  VAULT: 'microsoft',
  SETTINGS_KEY: Buffer.alloc(32, 3).toString('base64'),
};

function messageOf(act: () => unknown): string {
  try {
    act();
  } catch (err) {
    return String(err);
  }
  return '';
}

describe('config: a fresh copy, after db:up wrote its passwords', () => {
  it('starts as development on port 3000', () => {
    const config = loadConfig(laptop);

    expect(config.nodeEnv).toBe('development');
    expect(config.port).toBe(3000);
  });

  it('finds the practice database on this machine', () => {
    const { db } = loadConfig(laptop);

    expect({ host: db.host, port: db.port, name: db.name }).toEqual({
      host: '127.0.0.1',
      port: 5432,
      name: 'office_dev',
    });
    expect(db.appPassword.reveal()).toBe('app-password-of-this-laptop');
  });

  it('reads the port it is given', () => {
    expect(loadConfig({ ...laptop, PORT: '8080' }).port).toBe(8080);
  });

  it('runs as test when the tests say so', () => {
    expect(loadConfig({ ...laptop, NODE_ENV: 'test' }).nodeEnv).toBe('test');
  });

  it('reads where the database is, when it is told', () => {
    const { db } = loadConfig({
      ...laptop,
      DB_HOST: 'localhost',
      DB_PORT: '5433',
      DB_NAME: 'office_two',
    });

    expect({ host: db.host, port: db.port, name: db.name }).toEqual({
      host: 'localhost',
      port: 5433,
      name: 'office_two',
    });
  });
});

describe('config: refuses to start', () => {
  it('when the port is not a number', () => {
    expect(() => loadConfig({ ...laptop, PORT: 'abc' })).toThrowError(ConfigError);
    expect(() => loadConfig({ ...laptop, PORT: 'abc' })).toThrowError(/PORT/);
  });

  it('when the port is outside 1 to 65535', () => {
    expect(() => loadConfig({ ...laptop, PORT: '0' })).toThrowError(/PORT/);
    expect(() => loadConfig({ ...laptop, PORT: '70000' })).toThrowError(/PORT/);
    expect(() => loadConfig({ ...laptop, PORT: '80.5' })).toThrowError(/PORT/);
  });

  it('when the port is not written in plain digits', () => {
    expect(() => loadConfig({ ...laptop, PORT: '1e3' })).toThrowError(/PORT/);
    expect(() => loadConfig({ ...laptop, PORT: '0x50' })).toThrowError(/PORT/);
    expect(() => loadConfig({ ...laptop, PORT: '-80' })).toThrowError(/PORT/);
  });

  it('treats an empty value as not set, as in a copied .env.example', () => {
    const config = loadConfig({
      ...laptop,
      NODE_ENV: '',
      PORT: '',
      DB_HOST: '',
      DB_PORT: ' ',
      DB_NAME: '',
    });

    expect(config.nodeEnv).toBe('development');
    expect(config.port).toBe(3000);
    expect(config.db.name).toBe('office_dev');
    expect(() => loadConfig({ ...production, PORT: '  ' })).toThrowError(/PORT/);
  });

  it('when NODE_ENV is not development, test or production', () => {
    expect(() => loadConfig({ ...laptop, NODE_ENV: 'banana' })).toThrowError(/NODE_ENV/);
  });

  it('when the password of the app login is missing, and says how a laptop gets one', () => {
    const message = messageOf(() => loadConfig({}));

    expect(message).toContain('DB_APP_PASSWORD');
    expect(message).toContain('npm run db:up');
  });

  it('when the database port is not a whole number from 1 to 65535', () => {
    for (const port of ['abc', '0', '70000', '54.32', '-5432']) {
      expect(() => loadConfig({ ...laptop, DB_PORT: port })).toThrowError(/DB_PORT/);
    }
  });

  it('when the database name is not a plain name', () => {
    for (const name of [
      'office dev',
      'Office',
      'office-dev',
      '1office',
      'office;drop',
      'k'.repeat(64),
    ]) {
      expect(() => loadConfig({ ...laptop, DB_NAME: name })).toThrowError(/DB_NAME/);
    }
  });

  it('when the database host has a space or a slash in it', () => {
    for (const host of ['my host', 'db/internal', 'http://db']) {
      expect(() => loadConfig({ ...laptop, DB_HOST: host })).toThrowError(/DB_HOST/);
    }
  });

  it('in production, when anything is missing: nothing is assumed there', () => {
    const message = messageOf(() => loadConfig({ NODE_ENV: 'production' }));

    for (const name of [
      'PORT',
      'DB_HOST',
      'DB_PORT',
      'DB_NAME',
      'DB_APP_PASSWORD',
      'AUTH_PUBLIC_KEY_PATH',
      'MODULE_ID',
    ]) {
      expect(message).toContain(name);
    }
    expect(message).not.toContain('npm run db:up');
  });

  it('in production it starts when everything is set', () => {
    const config = loadConfig(production);

    expect(config.nodeEnv).toBe('production');
    expect(config.port).toBe(8080);
    expect({ host: config.db.host, port: config.db.port, name: config.db.name }).toEqual({
      host: 'db.internal',
      port: 6432,
      name: 'office',
    });
  });

  it('names every problem at once, so they are fixed in one go', () => {
    const message = messageOf(() => loadConfig({ NODE_ENV: 'banana', PORT: 'abc', DB_PORT: 'x' }));

    for (const name of ['NODE_ENV', 'PORT', 'DB_PORT', 'DB_APP_PASSWORD']) {
      expect(message).toContain(name);
    }
  });

  it('never repeats a value in the message: a value may be a secret', () => {
    const message = messageOf(() =>
      loadConfig({
        ...laptop,
        PORT: 'hunter2',
        DB_PORT: 'hunter3',
        DB_NAME: 'Hunter 4',
        DB_HOST: 'hunter 5',
      }),
    );

    expect(message).toContain('PORT');
    expect(message).not.toMatch(/hunter/i);
  });
});

describe('config: what a pass is checked against', () => {
  it('on a laptop: the public key that "npm run auth:keys" makes, and the module id office', () => {
    expect(loadConfig(laptop).auth).toEqual({
      publicKeyPath: 'keys/dev-public.pem',
      moduleId: 'office',
    });
  });

  it('reads the file and the module id it is given', () => {
    const config = loadConfig({
      ...laptop,
      AUTH_PUBLIC_KEY_PATH: '/etc/office/uos.pem',
      MODULE_ID: 'mod_18:office',
    });

    expect(config.auth).toEqual({
      publicKeyPath: '/etc/office/uos.pem',
      moduleId: 'mod_18:office',
    });
  });

  it('in production it uses what the platform gave', () => {
    expect(loadConfig(production).auth).toEqual({
      publicKeyPath: '/run/secrets/uos-public.pem',
      moduleId: 'office-prod-7',
    });
  });

  it('refuses a module id with a space in it, and a key path that is a whole key pasted in', () => {
    expect(() => loadConfig({ ...laptop, MODULE_ID: 'office module' })).toThrowError(/MODULE_ID/);
    const pasted = '-----BEGIN PRIVATE KEY-----\nMIIEvQhunter2\n-----END PRIVATE KEY-----';
    const message = messageOf(() => loadConfig({ ...laptop, AUTH_PUBLIC_KEY_PATH: pasted }));

    expect(message).toContain('AUTH_PUBLIC_KEY_PATH');
    expect(message).not.toContain('hunter2');
  });
});

describe('config: the password stays out of sight', () => {
  it('whatever prints the settings', () => {
    const config = loadConfig(laptop);

    expect(JSON.stringify(config)).not.toContain('app-password-of-this-laptop');
    expect(inspect(config, { depth: 9 })).not.toContain('app-password-of-this-laptop');
  });

  it('and the server is never given the passwords of the other two logins', () => {
    const config = loadConfig(laptop);

    expect(inspect(config, { depth: 9 })).not.toContain('admin-password');
    expect(JSON.stringify(Object.keys(config.db))).not.toMatch(/admin|superuser/i);
  });
});

describe('settings for running migrations (the admin login)', () => {
  it('reads where the database is and the admin password', () => {
    const settings = loadDbAdminSettings(laptop);

    expect({ host: settings.host, port: settings.port, name: settings.name }).toEqual({
      host: '127.0.0.1',
      port: 5432,
      name: 'office_dev',
    });
    expect(settings.adminPassword.reveal()).toBe('admin-password-of-this-laptop');
  });

  it('refuses when the admin password is missing, and names it', () => {
    const message = messageOf(() => loadDbAdminSettings({ DB_APP_PASSWORD: 'x' }));

    expect(message).toContain('DB_ADMIN_PASSWORD');
    expect(message).toContain('npm run db:up');
  });

  it('works in production too, where nothing is assumed', () => {
    const settings = loadDbAdminSettings({
      ...production,
      DB_ADMIN_PASSWORD: 'admin-of-production',
    });

    expect(settings.name).toBe('office');
    expect(() =>
      loadDbAdminSettings({ NODE_ENV: 'production', DB_ADMIN_PASSWORD: 'x' }),
    ).toThrowError(/DB_HOST/);
  });
});

describe('settings for the practice database (a laptop or a test machine)', () => {
  it('reads the three passwords and both database names', () => {
    const settings = loadDbLocalSettings(laptop);

    expect(settings.name).toBe('office_dev');
    expect(settings.testName).toBe('office_test');
    expect(settings.appPassword.reveal()).toBe('app-password-of-this-laptop');
    expect(settings.adminPassword.reveal()).toBe('admin-password-of-this-laptop');
    expect(settings.superuserPassword.reveal()).toBe('superuser-password-of-this-laptop');
  });

  it('names every missing password at once', () => {
    const message = messageOf(() => loadDbLocalSettings({}));

    for (const name of ['DB_APP_PASSWORD', 'DB_ADMIN_PASSWORD', 'DB_SUPERUSER_PASSWORD']) {
      expect(message).toContain(name);
    }
  });

  it('refuses a test database that could be the practice database: the tests wipe it', () => {
    expect(() => loadDbLocalSettings({ ...laptop, DB_TEST_NAME: 'office_dev' })).toThrowError(
      /DB_TEST_NAME/,
    );
    expect(() =>
      loadDbLocalSettings({ ...laptop, DB_NAME: 'office_test', DB_TEST_NAME: 'office_test' }),
    ).toThrowError(/DB_TEST_NAME/);
    expect(() => loadDbLocalSettings({ ...laptop, DB_TEST_NAME: 'office_tests' })).toThrowError(
      /_test/,
    );
  });

  it('never runs in production, even when every setting is there', () => {
    const message = messageOf(() =>
      loadDbLocalSettings({
        ...production,
        DB_TEST_NAME: 'office_test',
        DB_ADMIN_PASSWORD: 'admin-of-production',
        DB_SUPERUSER_PASSWORD: 'superuser-of-production',
      }),
    );

    expect(message).toContain('NODE_ENV is production');
    expect(message).toContain('never run there');
  });

  it('never repeats a value in the message', () => {
    const message = messageOf(() =>
      loadDbLocalSettings({ ...laptop, DB_TEST_NAME: 'Hunter 2', DB_PORT: 'hunter3' }),
    );

    expect(message).toContain('DB_TEST_NAME');
    expect(message).not.toMatch(/hunter/i);
  });
});

describe('config: where the files live', () => {
  it('on a laptop it is the stand-in, in a folder beside the code, unless another folder is named', () => {
    expect(loadConfig(laptop).vault).toEqual({ kind: 'standin', dir: '.vault' });
    expect(loadConfig({ ...laptop, VAULT_DIR: '/tmp/office-files' }).vault).toEqual({
      kind: 'standin',
      dir: '/tmp/office-files',
    });
  });

  it('production must say where, and never the stand-in: there the files live in Microsoft 365', () => {
    expect(loadConfig(production).vault).toEqual({ kind: 'microsoft' });
    expect(messageOf(() => loadConfig({ ...production, VAULT: '' }))).toContain(
      'VAULT is missing. In production nothing is assumed.',
    );
    expect(messageOf(() => loadConfig({ ...production, VAULT: 'standin' }))).toContain(
      'VAULT is standin. In production the files must live in the Microsoft 365 account',
    );
    // Staging alone (6 Dec, Sri: heavy made-up data): its made-up files may stay on its own disk.
    expect(
      loadConfig({
        ...production,
        OFFICE_STAGE: 'staging',
        VAULT: 'standin',
        VAULT_DIR: '/srv/office-staging/vault',
      }).vault,
    ).toEqual({ kind: 'standin', dir: '/srv/office-staging/vault' });
    expect(
      messageOf(() => loadConfig({ ...production, OFFICE_STAGE: 'live', VAULT: 'standin' })),
    ).toContain('VAULT is standin. In production the files must live in the Microsoft 365 account');
    expect(messageOf(() => loadConfig({ ...laptop, VAULT: 'dropbox' }))).toContain(
      'VAULT must be standin or microsoft.',
    );
    const withMs = loadConfig({
      ...production,
      MS_TENANT_ID: 'tenant-id',
      MS_CLIENT_ID: 'client-id',
      MS_CLIENT_SECRET: 'client-secret',
      MS_DRIVE_ID: 'drive-id',
    });
    expect(withMs.microsoft?.driveId).toBe('drive-id');
    expect(withMs.microsoft?.clientSecret.reveal()).toBe('client-secret');
    expect(messageOf(() => loadConfig({ ...production, MS_TENANT_ID: 'tenant-only' }))).toContain(
      'MS_CLIENT_ID is missing.',
    );
  });
});

describe('set up from the app (Batch 16)', () => {
  it('runs in production with no Microsoft, no AI and no office in the file', () => {
    const config = loadConfig({
      ...production,
      SIGNIN_PRIVATE_KEY_PATH: '/srv/office/keys/signin.pem',
    });
    expect(config.microsoft).toBeUndefined();
    expect(config.ai.provider).toBe('standin');
    expect(config.signIn).toEqual({
      privateKeyPath: '/srv/office/keys/signin.pem',
      passMinutes: 480,
    });
  });

  it('needs its own sealing key in production, of 32 bytes; never prints it', () => {
    expect(messageOf(() => loadConfig({ ...production, SETTINGS_KEY: '' }))).toContain(
      'SETTINGS_KEY is missing.',
    );
    const short = messageOf(() =>
      loadConfig({ ...production, SETTINGS_KEY: Buffer.alloc(16, 1).toString('base64') }),
    );
    expect(short).toContain('SETTINGS_KEY must be 32 bytes in base64');
    expect(short).not.toContain(Buffer.alloc(16, 1).toString('base64'));
  });

  it('takes a setup token of 32 letters or more, and hides it', () => {
    const token = 'a'.repeat(48);
    const config = loadConfig({ ...production, SETUP_TOKEN: token });
    expect(config.setupToken?.reveal()).toBe(token);
    expect(JSON.stringify(config)).not.toContain(token);
    expect(messageOf(() => loadConfig({ ...production, SETUP_TOKEN: 'short' }))).toContain(
      'SETUP_TOKEN must be at least 32 letters long',
    );
  });
});

describe("the office's own sign-in", () => {
  const on = {
    SIGNIN_PRIVATE_KEY_PATH: '/srv/office/keys/signin.pem',
    OFFICE_ORG_ID: '0a000000-0000-4000-8000-000000000001',
    OFFICE_CAMPUS_ID: '0a100000-0000-4000-8000-000000000001',
  };

  it('is off when its key is not named', () => {
    expect(loadConfig(laptop).signIn).toBeUndefined();
  });

  it('is on with its key and the office it serves; a pass lasts 480 minutes unless set', () => {
    expect(loadConfig({ ...laptop, ...on }).signIn).toEqual({
      privateKeyPath: '/srv/office/keys/signin.pem',
      orgId: on.OFFICE_ORG_ID,
      campusId: on.OFFICE_CAMPUS_ID,
      passMinutes: 480,
    });
    expect(loadConfig({ ...laptop, ...on, SIGNIN_PASS_MINUTES: '60' }).signIn?.passMinutes).toBe(
      60,
    );
  });

  it('refuses half a setting, an office that is not an id, and a pass of a strange length', () => {
    expect(messageOf(() => loadConfig({ ...laptop, OFFICE_ORG_ID: on.OFFICE_ORG_ID }))).toContain(
      'OFFICE_ORG_ID is set, but SIGNIN_PRIVATE_KEY_PATH is not: set both, or neither.',
    );
    expect(
      messageOf(() => loadConfig({ ...laptop, ...on, OFFICE_CAMPUS_ID: 'head-office' })),
    ).toContain('OFFICE_CAMPUS_ID must be the id of the office, as a UUID.');
    expect(
      messageOf(() =>
        loadConfig({
          ...laptop,
          SIGNIN_PRIVATE_KEY_PATH: on.SIGNIN_PRIVATE_KEY_PATH,
          OFFICE_ORG_ID: on.OFFICE_ORG_ID,
        }),
      ),
    ).toContain('Set OFFICE_ORG_ID and OFFICE_CAMPUS_ID together, or neither.');
    expect(messageOf(() => loadConfig({ ...laptop, ...on, SIGNIN_PASS_MINUTES: '2' }))).toContain(
      'SIGNIN_PASS_MINUTES must be a whole number of minutes from 5 to 1440.',
    );
  });
});
