import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { hintOf, keyFrom, seal, unseal } from '../../src/connections/seal';

const key = randomBytes(32);
const KEY_PASTED = 'sk-made-up-0123456789-abcdefghij-wxyz';

describe('sealing a pasted key', () => {
  it('opens again with the same server key, and the sealed text never holds the key', () => {
    const sealed = seal(KEY_PASTED, key);
    expect(sealed).not.toContain(KEY_PASTED);
    expect(sealed).not.toContain(Buffer.from(KEY_PASTED).toString('base64'));
    expect(unseal(sealed, key)).toBe(KEY_PASTED);
  });

  it('seals the same key differently each time', () => {
    expect(seal(KEY_PASTED, key)).not.toBe(seal(KEY_PASTED, key));
  });

  it('refuses a changed text, another server key, and nonsense: undefined, never a throw', () => {
    const sealed = seal(KEY_PASTED, key);
    const parts = sealed.split('.');
    const body = Buffer.from(parts[3] ?? '', 'base64url');
    body[0] = (body[0] ?? 0) ^ 1;
    parts[3] = body.toString('base64url');
    expect(unseal(parts.join('.'), key)).toBeUndefined();
    expect(unseal(sealed, randomBytes(32))).toBeUndefined();
    expect(unseal('v1.not.a.key', key)).toBeUndefined();
    expect(unseal('', key)).toBeUndefined();
  });

  it('reads the server key only as 32 bytes in base64', () => {
    const raw = randomBytes(32).toString('base64');
    expect(keyFrom(raw)?.length).toBe(32);
    expect(keyFrom(randomBytes(16).toString('base64'))).toBeUndefined();
    expect(keyFrom('not base64 at all')).toBeUndefined();
  });

  it('shows the last four letters of a long key, and nothing of a short one', () => {
    expect(hintOf(KEY_PASTED)).toBe('wxyz');
    expect(hintOf('short')).toBe('');
  });
});
