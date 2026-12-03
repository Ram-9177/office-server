import { DEV_KEY_FILES, makeDevKeys } from '../../src/auth';
import { loadEnv, ROOT, run } from '../db/lib/run';

/**
 * `npm run auth:keys` — makes this machine's own key pair for sign-in passes, once.
 *
 * Office never signs anyone in: on UOS the platform signs the passes. While Office is built on its own,
 * this pair stands in for the platform's. The private key stays on this machine, in a folder Git never
 * takes. When Office joins UOS the platform's public key replaces the public half, and this is not needed.
 */
// Every command is run the same way, as a promise. This one has nothing to wait for.
// eslint-disable-next-line @typescript-eslint/require-await
async function main(): Promise<void> {
  loadEnv();
  if ((process.env.NODE_ENV ?? '').trim() === 'production') {
    throw new Error(
      'auth:keys makes a practice key pair. Production uses the public key of the platform.',
    );
  }
  console.log(
    makeDevKeys(ROOT)
      ? `Made a key pair for this machine: ${DEV_KEY_FILES.privateKey} (never share it) and ${DEV_KEY_FILES.publicKey}.`
      : `This machine already has its key pair (${DEV_KEY_FILES.publicKey}). Nothing was changed.`,
  );
}

run(main);
