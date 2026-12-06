import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { DEV_KEY_FILES, loadPublicKey, makeDevKeys, mintPass } from '../../src/auth';
import { PERSON } from '../../src/db/seeds/people-and-structure';
import { appBehindThePassCheck, MODULE_ID, NOW, platform, scratchFolder } from '../support/passes';

const root = path.resolve(__dirname, '../..');

describe('the key pair a laptop makes for itself', () => {
  it('is two files: a private key only its owner can read, and the public key', () => {
    const folder = scratchFolder();

    const made = makeDevKeys(folder);

    expect(made).toBe(true);
    expect(readFileSync(path.join(folder, DEV_KEY_FILES.privateKey), 'utf8')).toContain(
      'BEGIN PRIVATE KEY',
    );
    expect(readFileSync(path.join(folder, DEV_KEY_FILES.publicKey), 'utf8')).toContain(
      'BEGIN PUBLIC KEY',
    );
    expect(statSync(path.join(folder, DEV_KEY_FILES.privateKey)).mode & 0o777).toBe(0o600);
    expect(
      loadPublicKey(path.join(folder, DEV_KEY_FILES.publicKey)).asymmetricKeyDetails?.modulusLength,
    ).toBe(2048);
  });

  it('is made once: a second call leaves the first pair as it is', () => {
    const folder = scratchFolder();
    makeDevKeys(folder);
    const first = readFileSync(path.join(folder, DEV_KEY_FILES.privateKey), 'utf8');

    expect(makeDevKeys(folder)).toBe(false);
    expect(readFileSync(path.join(folder, DEV_KEY_FILES.privateKey), 'utf8')).toBe(first);
  });

  it('lives in a folder Git never takes', () => {
    const ignored = (file: string) =>
      spawnSync('git', ['check-ignore', '-q', file], { cwd: root }).status === 0;

    expect(ignored(DEV_KEY_FILES.privateKey)).toBe(true);
    expect(ignored(DEV_KEY_FILES.publicKey)).toBe(true);
    expect(
      spawnSync('git', ['ls-files', 'keys'], { cwd: root, encoding: 'utf8' }).stdout.trim(),
    ).toBe('');
  });

  it('is not in the repository under any name: no file with a private key is tracked', () => {
    // A line that is nothing but the first line of a private key, as in a real key file.
    const tracked = spawnSync(
      'git',
      ['grep', '-l', '-e', '^-----BEGIN [A-Z ]*PRIVATE KEY-----$', '--', '.'],
      {
        cwd: root,
        encoding: 'utf8',
      },
    );

    expect(tracked.stdout.trim()).toBe('');
    expect(existsSync(path.join(root, '.gitignore'))).toBe(true);
  });
});

describe('a pass minted for a made-up person', () => {
  const person = {
    userId: PERSON.babu.id,
    orgId: PERSON.babu.orgId,
    campusId: PERSON.babu.campusId,
  };

  it('carries the fields of the build guide, and lasts fifteen minutes', () => {
    const pass = mintPass(
      platform.privateKey,
      { ...person, campusScope: 'SINGLE' },
      { moduleId: MODULE_ID, now: NOW },
    );
    const issued = Math.floor(NOW.getTime() / 1000);

    expect(jwt.decode(pass, { complete: true })?.header).toMatchObject({
      alg: 'RS256',
      typ: 'JWT',
    });
    expect(jwt.decode(pass)).toEqual({
      sub: PERSON.babu.id,
      org_id: PERSON.babu.orgId,
      campus_id: PERSON.babu.campusId,
      campus_scope: 'SINGLE',
      module_id: 'office',
      token_type: 'scoped',
      iat: issued,
      exp: issued + 15 * 60,
    });
  });

  it('lists the campuses only when the scope is PARTIAL', () => {
    const partial = mintPass(
      platform.privateKey,
      { ...person, campusScope: 'PARTIAL', allowedCampuses: [PERSON.babu.campusId] },
      { moduleId: MODULE_ID, now: NOW },
    );
    const all = mintPass(
      platform.privateKey,
      { ...person, campusScope: 'ALL', allowedCampuses: [PERSON.babu.campusId] },
      { moduleId: MODULE_ID, now: NOW },
    );

    expect(jwt.decode(partial)).toMatchObject({ allowed_campuses: [PERSON.babu.campusId] });
    expect(jwt.decode(all)).not.toHaveProperty('allowed_campuses');
  });

  it('can be made to last another length of time', () => {
    const pass = mintPass(
      platform.privateKey,
      { ...person, campusScope: 'SINGLE' },
      { moduleId: MODULE_ID, now: NOW, minutes: 1 },
    );
    const decoded = jwt.decode(pass) as { iat: number; exp: number };

    expect(decoded.exp - decoded.iat).toBe(60);
  });

  it('is accepted by the pass check', async () => {
    const pass = mintPass(
      platform.privateKey,
      { ...person, campusScope: 'SINGLE' },
      { moduleId: MODULE_ID, now: NOW },
    );

    const res = await request(appBehindThePassCheck())
      .get('/who')
      .set('Authorization', `Bearer ${pass}`);

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ userId: PERSON.babu.id });
  });
});
