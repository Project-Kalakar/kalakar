// DM-18 §05 (DM-00 §18): the saga primitive the four saga engines share. Each engine's database holds
// the same three tables under its own engine ID, reason namespace and principals.
export { stuckProcesses } from './stuck.js';
export { SagaError, type SagaErrorCode } from './errors.js';
export {
  SAGA_ENGINES,
  actorFits,
  canMove,
  isExplained,
  isPerson,
  isReasonCode,
  isTerminal,
  reasonFits,
  sagaRefOf,
  stepKeyOf,
  type CompensationOutcome,
  type SagaEngineId,
  type SagaStatus,
  type StepKind,
  type StepOutcome,
} from './model.js';
export {
  sagaStore,
  type Compensate,
  type Compensation,
  type DecideStep,
  type MoveSaga,
  type OpenSaga,
  type Resolve,
  type Saga,
  type SagaException,
  type SagaStep,
  type SagaStore,
  type StartSaga,
} from './store.js';
