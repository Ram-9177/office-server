import { createPublicKey, type KeyObject } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { ConfigError } from '../config';

/**
 * Reads the public key that passes are checked against, from the file `AUTH_PUBLIC_KEY_PATH` names.
 * Called once, at start. Anything wrong with the file stops the server, in plain words.
 *
 * On a laptop the file is the public half of the pair `npm run auth:keys` makes.
 * When Office joins UOS, the platform's public key takes its place.
 */
export function loadPublicKey(file: string): KeyObject {
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    throw new ConfigError([
      'AUTH_PUBLIC_KEY_PATH names a file that cannot be read. ' +
        'On a laptop, run "npm run auth:keys": it makes a key pair for that machine.',
    ]);
  }
  if (text.includes('PRIVATE KEY')) {
    throw new ConfigError([
      'AUTH_PUBLIC_KEY_PATH names a file that holds a private key. ' +
        'Office checks passes with the public key and must never hold the private one.',
    ]);
  }

  let key: KeyObject;
  try {
    key = createPublicKey(text);
  } catch {
    throw new ConfigError([
      'AUTH_PUBLIC_KEY_PATH must name a file that holds a public key in PEM form.',
    ]);
  }
  if (key.asymmetricKeyType !== 'rsa') {
    throw new ConfigError([
      'AUTH_PUBLIC_KEY_PATH must name an RSA public key: passes are signed with RS256.',
    ]);
  }
  if ((key.asymmetricKeyDetails?.modulusLength ?? 0) < 2048) {
    throw new ConfigError(['AUTH_PUBLIC_KEY_PATH must name an RSA key of 2048 bits or more.']);
  }
  return key;
}
