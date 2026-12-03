import { inspect } from 'node:util';

const SHOWN = '[personal]';
const values = new WeakMap<Personal, string>();

/**
 * A personal value in memory: a name, a phone number, an email, an address.
 *
 * It cannot leak by accident. Logging it, putting it in JSON or in a template string shows
 * `[personal]`; the value comes out only through `reveal()`, so every place that uses one can be
 * found by searching for that word (plan §B1.8). It is never stored: what is stored is a token.
 */
export class Personal {
  // Keeps a plain object with the same methods from passing as one.
  readonly #brand = true;

  private constructor(value: string) {
    values.set(this, value);
  }

  static of(value: string): Personal {
    return new Personal(value);
  }

  static is(value: unknown): value is Personal {
    return typeof value === 'object' && value !== null && #brand in value;
  }

  /** The value itself, at the moment of use. Never log it, never store it. */
  reveal(): string {
    return values.get(this) ?? '';
  }

  toString(): string {
    return SHOWN;
  }

  toJSON(): string {
    return SHOWN;
  }

  [Symbol.toPrimitive](): string {
    return SHOWN;
  }

  [inspect.custom](): string {
    return SHOWN;
  }
}
