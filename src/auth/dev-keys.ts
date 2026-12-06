import { generateKeyPairSync } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

/**
 * The key pair a laptop or a test machine makes for itself, to stand in for the platform's.
 * Both files live in `keys/`, which Git never takes. The private key never leaves the machine.
 */
export const DEV_KEY_FILES = {
  privateKey: 'keys/dev-private.pem',
  publicKey: 'keys/dev-public.pem',
} as const;

/**
 * Makes the pair under `root` if it is not there. Gives `true` when it made one, `false` when one was
 * already there, which it leaves as it is. Half a pair is refused: it cannot be trusted.
 */
export function makeDevKeys(root: string): boolean {
  const privateFile = path.join(root, DEV_KEY_FILES.privateKey);
  const publicFile = path.join(root, DEV_KEY_FILES.publicKey);
  const there = [existsSync(privateFile), existsSync(publicFile)];
  if (there[0] && there[1]) return false;
  if (there[0] || there[1]) {
    throw new Error(
      `Only one of the two key files is there (${DEV_KEY_FILES.privateKey}, ${DEV_KEY_FILES.publicKey}). ` +
        'Remove it and run "npm run auth:keys" again.',
    );
  }

  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  mkdirSync(path.dirname(privateFile), { recursive: true });
  writeFileSync(privateFile, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });
  // Only the person who owns the file may read the private key.
  chmodSync(privateFile, 0o600);
  writeFileSync(publicFile, publicKey.export({ type: 'spki', format: 'pem' }));
  return true;
}
