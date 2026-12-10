import { createHmac, randomBytes, randomInt, scrypt, timingSafeEqual } from 'node:crypto';

/**
 * Passwords and authenticator codes, with nothing but Node's own `crypto`: no library is added.
 *
 * A password is kept only as a scrypt hash with its own salt: slow on purpose, so a stolen copy of the
 * table cannot be guessed through quickly. An authenticator code is the six-digit time code of RFC 6238
 * (the one Google Authenticator and Microsoft Authenticator show), from a key the person's phone holds.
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

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function toBase32(bytes: Buffer): string {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += BASE32[(value << (5 - bits)) & 31];
  return out;
}

export function fromBase32(text: string): Buffer {
  const clean = text.replace(/[\s=-]/g, '').toUpperCase();
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of clean) {
    const at = BASE32.indexOf(ch);
    if (at === -1) throw new Error('Not base32.');
    value = (value << 5) | at;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

/** A new authenticator key: 20 random bytes, as base32, as the apps expect. */
export const newAuthenticatorKey = (): string => toBase32(randomBytes(20));

/** The 30-second step a moment falls in. */
export const stepOf = (at: Date): number => Math.floor(at.getTime() / 30_000);

/** The six-digit code of a key at a step (RFC 6238, HMAC-SHA1). */
export function codeAt(key: string, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac('sha1', fromBase32(key)).update(counter).digest();
  const offset = (mac[mac.length - 1] ?? 0) & 15;
  const number = (mac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000;
  return String(number).padStart(6, '0');
}

/**
 * Checks a code against the step of now and the one before and after (a phone's clock may be a little
 * off). Gives the step it matched, or nothing. A step already used is refused: a code works once.
 */
export function codeMatches(
  key: string,
  typed: string,
  at: Date,
  lastUsed: number | null,
): number | undefined {
  const code = typed.replace(/\s/g, '');
  if (!/^\d{6}$/.test(code)) return undefined;
  const now = stepOf(at);
  for (const step of [now - 1, now, now + 1]) {
    if (lastUsed !== null && step <= lastUsed) continue;
    if (timingSafeEqual(Buffer.from(codeAt(key, step)), Buffer.from(code))) return step;
  }
  return undefined;
}

/** The address an authenticator app reads (typed in, or one day from a QR picture). */
export const authenticatorUri = (key: string, login: string, office: string): string =>
  `otpauth://totp/${encodeURIComponent(`${office}:${login}`)}?secret=${key}&issuer=${encodeURIComponent(office)}&algorithm=SHA1&digits=6&period=30`;
