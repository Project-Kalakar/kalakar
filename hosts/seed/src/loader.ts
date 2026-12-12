import { ContractRegistry, type KalakarModule, type RunningModule } from '@kalakar/contracts';
import type { Log } from './log.js';

export interface LoadedModules {
  readonly modules: readonly { readonly folder: string; readonly running: RunningModule }[];
  readonly contracts: ContractRegistry;
  /** Stops every module, the last started first. All are stopped even if one fails. */
  readonly stop: () => Promise<void>;
}

/**
 * Starts every module and binds its contracts in-process (plan §B3). One that fails to start
 * stops the ones already started and fails the program: a half-loaded host would accept work it
 * cannot finish.
 */
export async function loadModules(
  modules: readonly KalakarModule[],
  env: Readonly<Record<string, string | undefined>>,
  log: Log = () => undefined,
): Promise<LoadedModules> {
  const folders = modules.map(({ folder }) => folder);
  if (new Set(folders).size !== folders.length) throw new Error('a module is listed twice');
  const contracts = new ContractRegistry();
  const started: { folder: string; running: RunningModule }[] = [];

  const stop = async (): Promise<void> => {
    const failures: unknown[] = [];
    for (const { running } of started.toReversed()) {
      try {
        await running.stop?.();
      } catch (error) {
        failures.push(error);
      }
    }
    started.length = 0;
    if (failures.length > 0) throw new AggregateError(failures, 'modules failed to stop');
  };

  for (const module of modules) {
    try {
      const running = await module.start({
        env,
        contracts: { resolve: contracts.resolve },
        provide: (token, implementation) => {
          contracts.bind(token, implementation);
        },
        alarm: (event, fields) => {
          log('alarm', event, { ...fields, module: module.folder });
        },
      });
      started.push({ folder: module.folder, running });
    } catch (error) {
      await stop();
      throw new Error(`${module.folder} failed to start`, { cause: error });
    }
  }
  return { modules: [...started], contracts, stop };
}
