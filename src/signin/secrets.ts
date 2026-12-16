import { randomBytes, randomInt, scrypt, timingSafeEqual } from 'node:crypto';

/**
 * Passwords, with nothing but Node's own `crypto`: no library is added.
 *
 * A password is kept only as a scrypt hash with its own salt: slow on purpose, so a stolen copy of the
 * table cannot be guessed through quickly. (The authenticator app was removed on 11 Dec 2026, Sri.)
 */
const COST = { N: 32768, r: 8, p: 1, keylen: 64 } as const;

function hashWith(password: string, salt: Buffer, cost: typeof COST): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(
      password.normalize('NFC'),
      salt,
      cost.keylen,
      { N: cost.N, r: cost.r, p: cost.p, maxmem: 128 * cost.N * cost.r * 2 },
      (err, key) => (err === null ? resolve(key) : reject(err)),
    );
  });
}

/** `scrypt$N$r$p$salt$hash`, with the salt and the hash in base64. */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await hashWith(password, salt, COST);
  return `scrypt$${COST.N}$${COST.r}$${COST.p}$${salt.toString('base64')}$${key.toString('base64')}`;
}

/** Does this password match the hash? Takes as long either way. A hash it cannot read never matches. */
export async function passwordMatches(password: string, stored: string): Promise<boolean> {
  const [kind, n, r, p, salt, hash] = stored.split('$');
  if (kind !== 'scrypt' || salt === undefined || hash === undefined) return false;
  const expected = Buffer.from(hash, 'base64');
  const key = await hashWith(password, Buffer.from(salt, 'base64'), {
    N: Number(n),
    r: Number(r),
    p: Number(p),
    keylen: expected.length,
  } as typeof COST);
  return key.length === expected.length && timingSafeEqual(key, expected);
}

/** A hash of no password, to spend the same time when there is no login of that name. */
export const NOBODY = hashPassword(randomBytes(24).toString('base64'));

/** A password the admin hands over once, to be changed at the first sign-in: easy to read aloud. */
export function temporaryPassword(): string {
  // No 0/O, 1/l/I: nothing that is misread when it is written on paper or read on a call.
  const letters = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const pick = () => letters[randomInt(letters.length)] ?? 'x';
  return Array.from({ length: 3 }, () => Array.from({ length: 4 }, pick).join('')).join('-');
}

/** Why a new password is refused, in words a person reads; or nothing when it may be used. */
const COMMON = new Set([
  'password',
  'passwd',
  'pass',
  'qwerty',
  'qwertyuiop',
  'asdf',
  'asdfgh',
  'asdfghjkl',
  'zxcvbnm',
  'welcome',
  'admin',
  'administrator',
  'letmein',
  'iloveyou',
  'india',
  'bharat',
  'hello',
  'abc',
  'abcd',
  'abcdef',
  'abcdefg',
  'abcdefgh',
  'login',
  'user',
  'test',
  'guest',
  'master',
  'secret',
  'changeme',
  'default',
  'office',
  'chairman',
  'college',
  'university',
  'smru',
  'stmarys',
  'sunshine',
  'princess',
  'football',
  'cricket',
  'monkey',
  'dragon',
  'superman',
  'krishna',
  'sairam',
  'omsairam',
  'jaihind',
  'ganesh',
  'lakshmi',
  'qazwsx',
  'trustno',
  'baseball',
  'shadow',
]);

export function passwordProblem(next: string, login: string): string | undefined {
  if (next.length < 10) return 'Make the new password at least 10 letters long.';
  if (next.length > 200) return 'Keep the new password under 200 letters.';
  if (next.toLowerCase().includes(login.toLowerCase().split('@')[0] ?? login)) {
    return 'Keep your login name out of your password.';
  }
  if (new Set(next).size < 5) return 'Use more different letters in the new password.';
  // Security, 10 Dec: the passwords tried first by anyone guessing, with their numbers and signs taken off.
  const letters = next.toLowerCase().replace(/[^a-z]/g, '');
  if (letters.length < 3)
    return 'Use some letters in the new password, not only numbers and signs.';
  if (COMMON.has(letters)) {
    return 'That password is one of the first ones people guess. Choose another, like three words you will remember.';
  }
  return undefined;
}
