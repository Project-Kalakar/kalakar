import { describe, expect, it } from '@jest/globals';
import { ContractError, ContractRegistry, contract, refuseEveryToken } from '../../src/index.js';

interface Greeter {
  readonly greet: (name: string) => string;
}
const greeter = contract<Greeter>('synthetic.greeter');

describe('ContractRegistry', () => {
  it('resolves what was bound, by name', () => {
    const registry = new ContractRegistry();
    registry.bind(greeter, { greet: (name) => `hello ${name}` });
    const { resolve } = registry;
    expect(resolve(greeter).greet('x')).toBe('hello x');
    expect(registry.resolve(contract<Greeter>('synthetic.greeter'))).toBe(resolve(greeter));
  });

  it('refuses a contract nobody provides, or two provide', () => {
    const registry = new ContractRegistry();
    expect(() => registry.resolve(greeter)).toThrow(ContractError);
    registry.bind(greeter, { greet: String });
    expect(() => {
      registry.bind(greeter, { greet: String });
    }).toThrow('bound twice');
  });

  it.each(['', 'greeter', 'Synthetic.greeter', 'a.b.c', 'a.B'])('refuses the name %p', (name) => {
    expect(() => contract(name)).toThrow(ContractError);
  });
});

describe('refuseEveryToken', () => {
  it('refuses', async () => {
    expect(await refuseEveryToken.verify('anything')).toBeNull();
  });
});
