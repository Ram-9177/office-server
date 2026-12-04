import { describe, expect, it } from 'vitest';
import {
  codeAt,
  codeMatches,
  fromBase32,
  hashPassword,
  newAuthenticatorKey,
  passwordMatches,
  passwordProblem,
  stepOf,
  temporaryPassword,
  toBase32,
} from '../../src/signin/secrets';

describe('passwords', () => {
  it('are kept as a salted hash: the same password twice gives two hashes, and both match', async () => {
    const one = await hashPassword('correct horse battery');
    const two = await hashPassword('correct horse battery');

    expect(one).toMatch(/^scrypt\$32768\$8\$1\$/);
    expect(one).not.toContain('correct');
    expect(one).not.toBe(two);
    expect(await passwordMatches('correct horse battery', one)).toBe(true);
    expect(await passwordMatches('correct horse battery', two)).toBe(true);
    expect(await passwordMatches('correct horse batterY', one)).toBe(false);
    expect(await passwordMatches('', one)).toBe(false);
    expect(await passwordMatches('anything', 'plain-text-password')).toBe(false);
  });

  it('a new password must be long, varied, and not the login name', () => {
    expect(passwordProblem('short', 'babu')).toBe(
      'Make the new password at least 10 letters long.',
    );
    expect(passwordProblem('aaaaaaaaaaaa', 'babu')).toBe(
      'Use more different letters in the new password.',
    );
    expect(passwordProblem('Babu-the-clerk-1', 'babu@office')).toBe(
      'Keep your login name out of your password.',
    );
    expect(passwordProblem('monsoon over the godavari', 'babu')).toBeUndefined();
  });

  it('a temporary password is easy to read aloud: no 0, O, 1, l or I', () => {
    for (let i = 0; i < 200; i += 1) {
      const made = temporaryPassword();
      expect(made).toMatch(/^[a-zA-Z2-9]{4}-[a-zA-Z2-9]{4}-[a-zA-Z2-9]{4}$/);
      expect(made).not.toMatch(/[01OlI]/);
    }
  });
});

describe('authenticator codes (RFC 6238)', () => {
  // The test key and times of RFC 6238, appendix B, for HMAC-SHA1 (the last six digits).
  const key = toBase32(Buffer.from('12345678901234567890'));

  it('give the codes of the RFC’s own table', () => {
    expect(key).toBe('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
    expect(fromBase32(key).toString()).toBe('12345678901234567890');
    const at = (seconds: number) => codeAt(key, stepOf(new Date(seconds * 1000)));
    expect(at(59)).toBe('287082');
    expect(at(1111111109)).toBe('081804');
    expect(at(1111111111)).toBe('050471');
    expect(at(1234567890)).toBe('005924');
    expect(at(2000000000)).toBe('279037');
  });

  it('a code is good for its 30 seconds and the steps either side; not before, not after', () => {
    const now = new Date('2026-12-03T06:00:15Z');
    const code = codeAt(key, stepOf(now));
    const later = (seconds: number) => new Date(now.getTime() + seconds * 1000);

    expect(codeMatches(key, code, now, null)).toBe(stepOf(now));
    expect(codeMatches(key, ` ${code.slice(0, 3)} ${code.slice(3)} `, now, null)).toBe(stepOf(now));
    expect(codeMatches(key, code, later(30), null)).toBe(stepOf(now));
    expect(codeMatches(key, code, later(-30), null)).toBe(stepOf(now));
    expect(codeMatches(key, code, later(75), null)).toBeUndefined();
    expect(codeMatches(key, code, later(-75), null)).toBeUndefined();
  });

  it('a code works once: its step, or an older one, is refused after use', () => {
    const now = new Date('2026-12-03T06:00:15Z');
    const code = codeAt(key, stepOf(now));

    expect(codeMatches(key, code, now, stepOf(now))).toBeUndefined();
    expect(codeMatches(key, code, now, stepOf(now) - 2)).toBe(stepOf(now));
  });

  it('anything but six digits is refused without a thought', () => {
    const now = new Date('2026-12-03T06:00:15Z');
    for (const typed of ['', '12345', '1234567', 'abcdef', '12 34 5a']) {
      expect(codeMatches(key, typed, now, null), typed).toBeUndefined();
    }
  });

  it('a new key is 20 random bytes in base32', () => {
    const one = newAuthenticatorKey();
    expect(one).toMatch(/^[A-Z2-7]{32}$/);
    expect(fromBase32(one)).toHaveLength(20);
    expect(newAuthenticatorKey()).not.toBe(one);
  });
});
