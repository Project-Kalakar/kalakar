import type { KalakarModule } from './module.js';
import { ContractRegistry } from './registry.js';

/**
 * Starts one module by itself and keeps it up until it is told to stop (plan §B1.5). Contracts it
 * asks of other services are not bound here, so a call that needs one fails and says which.
 */
export async function runAlone(module: KalakarModule): Promise<void> {
  const contracts = new ContractRegistry();
  const running = await module.start({
    env: process.env,
    contracts: { resolve: contracts.resolve },
    provide: (token, implementation) => {
      contracts.bind(token, implementation);
    },
  });
  // Keeps the program up while it has nothing to do but answer.
  const alive = setInterval(() => undefined, 60_000);
  const stop = (): void => {
    clearInterval(alive);
    void Promise.resolve(running.stop?.()).then(
      () => process.exit(0),
      () => process.exit(1),
    );
  };
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
}
