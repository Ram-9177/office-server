import { generateKeyPairSync } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadPublicKey } from '../../src/auth';
import { makeKeyPair, platform, publicKeyFile, scratchFolder } from '../support/passes';

function messageOf(act: () => unknown): string {
  try {
    act();
  } catch (err) {
    return String(err);
  }
  return '';
}

describe('the public key the passes are checked against', () => {
  it('is read from the file the settings name', () => {
    const key = loadPublicKey(publicKeyFile());

    expect(key.type).toBe('public');
    expect(key.export({ type: 'spki', format: 'pem' }).toString()).toBe(platform.publicPem);
  });

  it('a file that is not there stops the server, and says how a laptop gets one', () => {
    const message = messageOf(() => loadPublicKey(path.join(scratchFolder(), 'nothing-here.pem')));

    expect(message).toContain('AUTH_PUBLIC_KEY_PATH');
    expect(message).toContain('npm run auth:keys');
    // The setting is named, its value is not repeated: a value may be a secret typed under the wrong name.
    expect(message).not.toContain('nothing-here.pem');
  });

  it('a file that holds a private key is refused: Office never holds the private key', () => {
    const message = messageOf(() => loadPublicKey(publicKeyFile(platform.privatePem)));

    expect(message).toContain('private key');
    expect(message).not.toContain('BEGIN');
  });

  it('a file that holds something else is refused', () => {
    expect(messageOf(() => loadPublicKey(publicKeyFile('hello, I am not a key')))).toContain(
      'AUTH_PUBLIC_KEY_PATH',
    );
  });

  it('a key that is not RSA is refused: passes are RS256', () => {
    const { publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    const file = path.join(scratchFolder(), 'ec.pem');
    writeFileSync(file, publicKey.export({ type: 'spki', format: 'pem' }));

    expect(messageOf(() => loadPublicKey(file))).toContain('RS256');
  });

  it('an RSA key shorter than 2048 bits is refused', () => {
    expect(messageOf(() => loadPublicKey(publicKeyFile(makeKeyPair(1024).publicPem)))).toContain(
      '2048',
    );
  });
});
