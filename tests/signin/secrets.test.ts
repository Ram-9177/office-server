import { describe, expect, it } from 'vitest';
import {
  hashPassword,
  passwordMatches,
  passwordProblem,
  temporaryPassword,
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
