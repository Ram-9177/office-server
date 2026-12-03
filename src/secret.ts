import { inspect } from 'node:util';

/**
 * A value that must never reach a log, an error or a screen: a password, later a private key.
 *
 * It prints as `[hidden]` whatever prints it: turned into text, written as JSON, or shown by the console.
 * The only way to the value is `reveal()`, so every place that uses it can be found by that name.
 */
export class Secret {
  readonly #value: string;

  constructor(value: string) {
    this.#value = value;
  }

  /** The value itself. Hand it straight to what needs it; never keep it or print it. */
  reveal(): string {
    return this.#value;
  }

  toString(): string {
    return '[hidden]';
  }

  toJSON(): string {
    return '[hidden]';
  }

  [inspect.custom](): string {
    return '[hidden]';
  }
}
