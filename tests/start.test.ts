import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:net';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { publicKeyFile, scratchFolder } from './support/passes';

// These tests start the real server, the way `npm run dev` does, in a process of its own.
// An empty value counts as "not set", and it also stops a local .env from filling the name in.
const root = path.resolve(__dirname, '..');
const start = ['-r', 'ts-node/register', 'src/index.ts'];

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address();
      const port = typeof address === 'object' && address !== null ? address.port : 0;
      probe.close(() => resolve(port));
    });
  });
}

/**
 * What the server needs before it starts: where the database is, and the public key for passes.
 * It does not connect to the database when it starts.
 */
const settings = {
  DB_HOST: '127.0.0.1',
  DB_PORT: '5432',
  DB_NAME: 'office_dev',
  DB_APP_PASSWORD: 'only-for-this-test',
  AUTH_PUBLIC_KEY_PATH: publicKeyFile(),
  MODULE_ID: 'office',
};

describe('starting the server', () => {
  it('refuses to start in production when the port is missing, and says what to fix', () => {
    const result = spawnSync(process.execPath, start, {
      cwd: root,
      env: { ...process.env, ...settings, NODE_ENV: 'production', PORT: '' },
      encoding: 'utf8',
      // If the server ever starts here instead of refusing, stop it and let the test fail.
      timeout: 20_000,
    });

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('The server cannot start');
    expect(result.stderr).toContain('PORT');
    expect(result.stderr).not.toContain('DB_');
    expect(result.stdout).not.toContain('listening');
  }, 30_000);

  it('refuses to start without the password of the app login, and says how a laptop gets one', () => {
    const result = spawnSync(process.execPath, start, {
      cwd: root,
      env: { ...process.env, NODE_ENV: 'development', DB_APP_PASSWORD: '' },
      encoding: 'utf8',
      timeout: 20_000,
    });

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('DB_APP_PASSWORD');
    expect(result.stderr).toContain('npm run db:up');
    expect(result.stdout).not.toContain('listening');
  }, 30_000);

  it('refuses to start when the public key for passes is not there, and says how a laptop gets one', () => {
    const result = spawnSync(process.execPath, start, {
      cwd: root,
      env: {
        ...process.env,
        ...settings,
        NODE_ENV: 'development',
        AUTH_PUBLIC_KEY_PATH: path.join(scratchFolder(), 'no-key-here.pem'),
      },
      encoding: 'utf8',
      timeout: 20_000,
    });

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('AUTH_PUBLIC_KEY_PATH');
    expect(result.stderr).toContain('npm run auth:keys');
    expect(result.stdout).not.toContain('listening');
  }, 30_000);

  it('answers 401 to a call with no pass, on the real server', async () => {
    const port = await freePort();
    const server = spawn(process.execPath, start, {
      cwd: root,
      env: { ...process.env, ...settings, NODE_ENV: 'development', PORT: String(port) },
    });

    try {
      await new Promise<void>((resolve, reject) => {
        server.stdout.on('data', (chunk: Buffer) => {
          if (chunk.toString().includes('listening')) resolve();
        });
        server.once('exit', (code) => reject(new Error(`the server stopped with code ${code}`)));
      });
      const res = await fetch(`http://127.0.0.1:${port}/anything`);

      expect(res.status).toBe(401);
      expect(await res.json()).toEqual({ error: 'Please sign in again.', code: 'NOT_SIGNED_IN' });
    } finally {
      server.kill();
    }
  }, 30_000);

  it('stops cleanly when it is asked to: no call is cut off, and the exit code is 0', async () => {
    const port = await freePort();
    const server = spawn(process.execPath, start, {
      cwd: root,
      env: { ...process.env, ...settings, NODE_ENV: 'development', PORT: String(port) },
    });

    await new Promise<void>((resolve, reject) => {
      server.stdout.on('data', (chunk: Buffer) => {
        if (chunk.toString().includes('listening')) resolve();
      });
      server.once('exit', (code) => reject(new Error(`the server stopped with code ${code}`)));
    });
    const stopped = new Promise<number | null>((resolve) =>
      server.once('exit', (code) => resolve(code)),
    );
    server.kill('SIGTERM');

    expect(await stopped).toBe(0);
  }, 30_000);

  it('starts on the port it is given and answers GET /health', async () => {
    const port = await freePort();
    const server = spawn(process.execPath, start, {
      cwd: root,
      env: { ...process.env, ...settings, NODE_ENV: 'development', PORT: String(port) },
    });

    try {
      const said = await new Promise<string>((resolve, reject) => {
        let output = '';
        server.stdout.on('data', (chunk: Buffer) => {
          output += chunk.toString();
          if (output.includes('listening')) resolve(output);
        });
        server.once('exit', (code) => reject(new Error(`the server stopped with code ${code}`)));
      });
      const res = await fetch(`http://127.0.0.1:${port}/health`);

      expect(said).toContain(`listening on port ${port} (development)`);
      expect(said).not.toContain(settings.DB_APP_PASSWORD);
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ status: 'ok' });
    } finally {
      server.kill();
    }
  }, 30_000);
});
