/**
 * In-process contracts (plan §B1.1, §B3): a service calls another only through a typed interface
 * declared in this package, and the host binds the implementation.
 */

declare const contractType: unique symbol;

/** The name of a contract, carrying its interface type. */
export interface ContractToken<T> {
  readonly name: string;
  readonly [contractType]?: T;
}

export function contract<T>(name: string): ContractToken<T> {
  if (!/^[a-z][a-z-]*\.[a-z][a-zA-Z]*$/.test(name)) throw new ContractError(name, 'bad name');
  return { name };
}

export class ContractError extends Error {
  override readonly name = 'ContractError';
  constructor(contractName: string, problem: string) {
    super(`contract ${contractName}: ${problem}`);
  }
}

/** Gives a module the contracts other modules provide. */
export interface ContractResolver {
  /**
   * A contract's implementation. Resolve it when it is used, not while starting: modules start in
   * any order.
   */
  readonly resolve: <T>(token: ContractToken<T>) => T;
}

export class ContractRegistry implements ContractResolver {
  readonly #bound = new Map<string, unknown>();

  bind<T>(token: ContractToken<T>, implementation: T): void {
    if (this.#bound.has(token.name)) throw new ContractError(token.name, 'bound twice');
    this.#bound.set(token.name, implementation);
  }

  /** The implementation, or undefined if no loaded module provides it. */
  find = <T>(token: ContractToken<T>): T | undefined =>
    this.#bound.get(token.name) as T | undefined;

  resolve = <T>(token: ContractToken<T>): T => {
    if (!this.#bound.has(token.name)) throw new ContractError(token.name, 'not bound');
    return this.#bound.get(token.name) as T;
  };
}
