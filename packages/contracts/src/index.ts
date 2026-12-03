// Typed interfaces between services, engines and the host (plan §B1.1). Each service adds its own
// contract here when it is built.
export {
  refuseEveryToken,
  type AccessTokenVerifier,
  type Bff,
  type BffRequest,
  type BffResponse,
  type CallerIdentity,
} from './bff.js';
export type {
  HealthCheck,
  Job,
  JobSchedule,
  KalakarModule,
  ModuleContext,
  RunningModule,
} from './module.js';
export {
  ContractError,
  ContractRegistry,
  contract,
  type ContractResolver,
  type ContractToken,
} from './registry.js';
export { ACCESS } from './access.js';
export { VAULT } from './vault.js';
