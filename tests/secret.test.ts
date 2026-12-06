import { inspect } from 'node:util';
import { describe, expect, it } from 'vitest';
import { Secret } from '../src/secret';

describe('a secret value', () => {
  const secret = new Secret('hunter2');

  it('gives its value only when asked for it by name', () => {
    expect(secret.reveal()).toBe('hunter2');
  });

  it('stays hidden when it is turned into text', () => {
    expect(String(secret)).toBe('[hidden]');
    expect(`${secret.toString()} and ${String(secret)}`).not.toContain('hunter2');
  });

  it('stays hidden when the settings are written out as JSON', () => {
    expect(JSON.stringify({ password: secret })).toBe('{"password":"[hidden]"}');
  });

  it('stays hidden when the console prints it', () => {
    expect(inspect(secret)).toBe('[hidden]');
    expect(inspect({ db: { password: secret } }, { depth: 5 })).not.toContain('hunter2');
  });

  it('has no property that holds the value', () => {
    expect(Object.keys(secret)).toEqual([]);
    expect(JSON.stringify(Object.entries(secret))).not.toContain('hunter2');
  });
});
