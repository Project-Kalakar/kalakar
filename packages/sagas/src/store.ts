import type { Tx } from '@kalakar/db';
import { newId, newUuidV7, type Id, type Uuid } from '@kalakar/ids';
import { ruleInForceOrNone, type Queryable, type RulePin } from '@kalakar/rules';
import { SagaError } from './errors.js';
import {
  CORRELATION,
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

/** One running process (T-18.06). */
export interface Saga {
  readonly sagaId: Id<'saga'>;
  readonly sagaRef: string;
  readonly engineId: SagaEngineId;
  readonly sagaType: string;
  readonly correlationId: string;
  readonly businessKey: string;
  readonly currentStep: string;
  readonly currentStepKind: StepKind;
  readonly status: SagaStatus;
  readonly statusReasonCode: string | null;
  readonly rule: RulePin;
  readonly isSynthetic: boolean;
  readonly startedAt: Date;
  readonly updatedAt: Date;
  readonly deadlineAt: Date | null;
  readonly endedAt: Date | null;
}

/** A saga still open, with a deadline: what `dueWithin` lists. */
export interface OpenSaga extends Saga {
  readonly status: 'running' | 'awaiting' | 'compensating';
  readonly deadlineAt: Date;
}

/** One attempt at one step (T-18.07). */
export interface SagaStep {
  readonly sagaId: Uuid;
  readonly sagaRef: string;
  readonly stepSeq: number;
  readonly stepName: string;
  readonly attempt: number;
  readonly outcome: StepOutcome;
  readonly reasonCode: string | null;
  readonly idempotencyKey: string;
  readonly request: unknown;
  readonly response: unknown;
  readonly startedAt: Date;
  readonly endedAt: Date | null;
}

/** One compensating action, or a person's resolution of one (T-18.08). */
export interface Compensation {
  readonly compensationId: Uuid;
  readonly sagaId: Uuid;
  readonly forStepSeq: number;
  readonly action: string;
  readonly reasonCode: string;
  readonly outcome: CompensationOutcome;
  readonly actor: string;
  readonly recordedAt: Date;
  readonly resolves: Uuid | null;
}

/** A row of `app.exception_queue`: a manual compensation nobody has resolved yet. */
export interface SagaException {
  readonly compensationId: Uuid;
  readonly sagaRef: string;
  readonly sagaType: string;
  readonly businessKey: string;
  readonly forStepSeq: number;
  readonly action: string;
  readonly reasonCode: string;
  readonly recordedAt: Date;
}

export interface StartSaga {
  readonly type: string;
  readonly businessKey: string;
  readonly correlationId: string;
  readonly isSynthetic: boolean;
  /** Its first step, a forward one: a saga is born running (KLK.SAGA_BIRTH). */
  readonly step: string;
  /** The start, and the instant whose rule version it runs under (S02). */
  readonly at: Date;
  readonly deadlineAt?: Date | null;
}

export interface MoveSaga {
  readonly status?: SagaStatus;
  readonly step?: string;
  /** Required on compensating, failed and abandoned, in the engine's namespace; refused elsewhere. */
  readonly reason?: string;
  /** Left as it is when not given; `null` clears it. */
  readonly deadlineAt?: Date | null;
  readonly at: Date;
}

export interface DecideStep {
  readonly outcome: StepOutcome;
  /** Any namespace (QC.MATERIAL_MISMATCH); required unless the step succeeded, refused if it did. */
  readonly reason?: string;
  readonly response?: unknown;
  readonly at: Date;
}

export interface Compensate {
  readonly forStepSeq: number;
  readonly action: string;
  readonly reason: string;
  readonly outcome: CompensationOutcome;
  readonly actor: string;
  readonly at: Date;
}

export interface Resolve {
  readonly compensationId: string;
  readonly outcome: 'succeeded' | 'failed';
  readonly reason: string;
  /** A person: only a person closes an exception (C09). */
  readonly actor: string;
  readonly at: Date;
}

export interface SagaStore {
  /** Starts a saga, or gives the one already started for that key (the duplicate-saga guard, S03). */
  readonly start: (tx: Tx, input: StartSaga) => Promise<{ saga: Saga; started: boolean }>;
  /** Moves a saga along an edge, to a step, or to a deadline; refused if it moved since `saga` was read. */
  readonly move: (tx: Tx, saga: Saga, change: MoveSaga) => Promise<Saga>;
  /**
   * The next attempt at a step, written pending with its derived key; or, while an attempt is still
   * pending, that attempt again, to send the same key (a resume is not a retry).
   */
  readonly begin: (
    tx: Tx,
    saga: Saga,
    stepName: string,
    input: { readonly request?: unknown; readonly at: Date },
  ) => Promise<{ step: SagaStep; resumed: boolean }>;
  /** Decides a pending attempt, once. */
  readonly decide: (tx: Tx, step: SagaStep, input: DecideStep) => Promise<SagaStep>;
  readonly compensate: (tx: Tx, saga: Saga, input: Compensate) => Promise<Compensation>;
  /** A person closes a manual compensation of this saga: a new row, never an edit (C07 to C11). */
  readonly resolve: (tx: Tx, saga: Saga, input: Resolve) => Promise<Compensation>;
  readonly get: (db: Queryable, sagaId: string) => Promise<Saga | undefined>;
  /** The saga as it is now, its row locked until the transaction ends: a check-then-act's read. */
  readonly lock: (tx: Tx, sagaId: string) => Promise<Saga | undefined>;
  readonly byRef: (db: Queryable, sagaRef: string) => Promise<Saga | undefined>;
  readonly byKey: (db: Queryable, type: string, businessKey: string) => Promise<Saga | undefined>;
  readonly steps: (db: Queryable, sagaId: string) => Promise<SagaStep[]>;
  readonly exceptions: (db: Queryable) => Promise<SagaException[]>;
  /** Open sagas of a kind whose deadline is in [from, to), earliest first. */
  readonly dueWithin: (db: Queryable, type: string, from: Date, to: Date) => Promise<OpenSaga[]>;
}

const SAGA_COLUMNS = `saga_id, saga_ref, engine_id, saga_type, correlation_id, business_key,
  current_step, current_step_kind, status, status_reason_code, rule_version_id, rule_set,
  rule_version_no, is_synthetic, started_at, updated_at, deadline_at, ended_at`;

const STEP_COLUMNS = `saga_id, saga_ref, step_seq, step_name, step_attempt, outcome, reason_code,
  idempotency_key, request, response, started_at, ended_at`;

const COMPENSATION_COLUMNS = `compensation_id, saga_id, for_step_seq, action, reason_code, outcome,
  actor, recorded_at, resolves_compensation_id`;

interface SagaRow {
  saga_id: Id<'saga'>;
  saga_ref: string;
  engine_id: SagaEngineId;
  saga_type: string;
  correlation_id: string;
  business_key: string;
  current_step: string;
  current_step_kind: StepKind;
  status: SagaStatus;
  status_reason_code: string | null;
  rule_version_id: string;
  rule_set: string;
  rule_version_no: number;
  is_synthetic: boolean;
  started_at: Date;
  updated_at: Date;
  deadline_at: Date | null;
  ended_at: Date | null;
}

interface StepRow {
  saga_id: Uuid;
  saga_ref: string;
  step_seq: number;
  step_name: string;
  step_attempt: number;
  outcome: StepOutcome;
  reason_code: string | null;
  idempotency_key: string;
  request: unknown;
  response: unknown;
  started_at: Date;
  ended_at: Date | null;
}

interface CompensationRow {
  compensation_id: Uuid;
  saga_id: Uuid;
  for_step_seq: number;
  action: string;
  reason_code: string;
  outcome: CompensationOutcome;
  actor: string;
  recorded_at: Date;
  resolves_compensation_id: Uuid | null;
}

const toSaga = (row: SagaRow): Saga => ({
  sagaId: row.saga_id,
  sagaRef: row.saga_ref,
  engineId: row.engine_id,
  sagaType: row.saga_type,
  correlationId: row.correlation_id,
  businessKey: row.business_key,
  currentStep: row.current_step,
  currentStepKind: row.current_step_kind,
  status: row.status,
  statusReasonCode: row.status_reason_code,
  rule: {
    ruleVersionId: row.rule_version_id,
    ruleSet: row.rule_set,
    versionNo: row.rule_version_no,
  },
  isSynthetic: row.is_synthetic,
  startedAt: row.started_at,
  updatedAt: row.updated_at,
  deadlineAt: row.deadline_at,
  endedAt: row.ended_at,
});

const toStep = (row: StepRow): SagaStep => ({
  sagaId: row.saga_id,
  sagaRef: row.saga_ref,
  stepSeq: row.step_seq,
  stepName: row.step_name,
  attempt: row.step_attempt,
  outcome: row.outcome,
  reasonCode: row.reason_code,
  idempotencyKey: row.idempotency_key,
  request: row.request,
  response: row.response,
  startedAt: row.started_at,
  endedAt: row.ended_at,
});

const toCompensation = (row: CompensationRow): Compensation => ({
  compensationId: row.compensation_id,
  sagaId: row.saga_id,
  forStepSeq: row.for_step_seq,
  action: row.action,
  reasonCode: row.reason_code,
  outcome: row.outcome,
  actor: row.actor,
  recordedAt: row.recorded_at,
  resolves: row.resolves_compensation_id,
});

/** The row an INSERT or UPDATE … RETURNING wrote: there is always one. */
function returned<R>(rows: readonly R[]): R {
  const [row] = rows;
  if (row === undefined) throw new Error('RETURNING gave no row');
  return row;
}

/** jsonb is written as text and cast, so an array is never taken for a PostgreSQL array. */
const json = (value: unknown): string | null =>
  value === undefined || value === null ? null : JSON.stringify(value);

/**
 * DM-18 §05's saga primitive over one engine's database: `app.saga_instance`, `app.saga_step` and
 * `app.compensation_log`, with the reference tables the engine reads and cannot write. Every write
 * locks the saga's row first, so two handlers of one saga take turns; every refusal the schema
 * would make is named first, as a `SagaError`.
 */
export function sagaStore(engine: SagaEngineId): SagaStore {
  async function locked(tx: Tx, sagaId: string): Promise<Saga> {
    const { rows } = await tx.query<SagaRow>(
      `SELECT ${SAGA_COLUMNS} FROM app.saga_instance WHERE saga_id = $1 FOR NO KEY UPDATE`,
      [sagaId],
    );
    const row = rows[0];
    if (row === undefined) throw new SagaError('SAGA.MOVED', `no saga ${sagaId}`);
    return toSaga(row);
  }

  async function stepKind(db: Queryable, type: string, step: string): Promise<StepKind> {
    const { rows } = await db.query<{ step_kind: StepKind }>(
      `SELECT step_kind FROM app.saga_step_definition WHERE saga_type = $1 AND step_name = $2`,
      [type, step],
    );
    const kind = rows[0]?.step_kind;
    if (kind === undefined) throw new SagaError('SAGA.UNKNOWN_STEP', `${type}.${step}`);
    return kind;
  }

  async function oneSaga(db: Queryable, where: string, params: unknown[]) {
    const { rows } = await db.query<SagaRow>(
      `SELECT ${SAGA_COLUMNS} FROM app.saga_instance WHERE engine_id = $1 AND ${where}`,
      [engine, ...params],
    );
    return rows[0] === undefined ? undefined : toSaga(rows[0]);
  }

  const byKey = (db: Queryable, type: string, businessKey: string) =>
    oneSaga(db, 'saga_type = $2 AND business_key = $3', [type, businessKey]);

  return {
    async start(tx, input) {
      const existing = await byKey(tx, input.type, input.businessKey);
      if (existing !== undefined) return { saga: existing, started: false };
      const { rows: kinds } = await tx.query<{ rule_set: string; business_key_pattern: string }>(
        `SELECT rule_set, business_key_pattern FROM app.saga_kind WHERE saga_type = $1`,
        [input.type],
      );
      const kind = kinds[0];
      if (kind === undefined) throw new SagaError('SAGA.UNKNOWN_KIND', input.type);
      if ((await stepKind(tx, input.type, input.step)) !== 'forward') {
        throw new SagaError('SAGA.STEP_KIND', `${input.type} is born at ${input.step}`);
      }
      // The kind's own pattern, matched by PostgreSQL exactly as its CHECK matches it (S05).
      const { rows: form } = await tx.query<{ fits: boolean }>('SELECT $1 ~ $2 AS fits', [
        input.businessKey,
        kind.business_key_pattern,
      ]);
      if (form[0]?.fits !== true) throw new SagaError('SAGA.BAD_KEY', input.type);
      if (!CORRELATION.test(input.correlationId)) throw new SagaError('SAGA.BAD_CORRELATION');
      if (
        input.deadlineAt !== undefined &&
        input.deadlineAt !== null &&
        input.deadlineAt <= input.at
      ) {
        throw new SagaError('SAGA.CLOCK', 'a deadline after the start');
      }
      const rule = await ruleInForceOrNone(tx, kind.rule_set, input.at);
      if (rule === undefined) throw new SagaError('SAGA.NO_RULE', kind.rule_set);
      const sagaId = newId('saga', input.at);
      const { rows } = await tx.query<SagaRow>(
        `INSERT INTO app.saga_instance (saga_id, engine_id, saga_type, correlation_id,
           business_key, current_step, status, rule_version_id, is_synthetic, started_at,
           deadline_at, saga_ref, business_key_pattern, current_step_kind, rule_set,
           rule_version_no)
         VALUES ($1, $2, $3, $4, $5, $6, 'running', $7, $8, $9, $10, $11, $12, 'forward', $13, $14)
         ON CONFLICT ON CONSTRAINT saga_instance_key_uq DO NOTHING
         RETURNING ${SAGA_COLUMNS}`,
        [
          sagaId,
          engine,
          input.type,
          input.correlationId,
          input.businessKey,
          input.step,
          rule.ruleVersionId,
          input.isSynthetic,
          input.at,
          input.deadlineAt ?? null,
          sagaRefOf(sagaId),
          kind.business_key_pattern,
          rule.ruleSet,
          rule.versionNo,
        ],
      );
      if (rows[0] !== undefined) return { saga: toSaga(rows[0]), started: true };
      // Another delivery of the same event started it first and has committed.
      const raced = await byKey(tx, input.type, input.businessKey);
      if (raced === undefined) throw new SagaError('SAGA.MOVED', input.businessKey);
      return { saga: raced, started: false };
    },

    async move(tx, saga, change) {
      const current = await locked(tx, saga.sagaId);
      if (isTerminal(current.status)) {
        throw new SagaError('SAGA.TERMINAL', `${current.sagaRef} is ${current.status}`);
      }
      if (current.updatedAt.getTime() !== saga.updatedAt.getTime()) {
        throw new SagaError('SAGA.MOVED', current.sagaRef);
      }
      const status = change.status ?? current.status;
      if (status !== current.status && !canMove(current.status, status)) {
        throw new SagaError('SAGA.TRANSITION', `${current.status} -> ${status}`);
      }
      const step = change.step ?? current.currentStep;
      const kind =
        step === current.currentStep
          ? current.currentStepKind
          : await stepKind(tx, current.sagaType, step);
      if (
        (status === 'compensating' && kind !== 'compensation') ||
        ((status === 'running' || status === 'awaiting') && kind !== 'forward')
      ) {
        throw new SagaError('SAGA.STEP_KIND', `${status} at ${step}`);
      }
      let reason: string | null = null;
      if (isExplained(status)) {
        reason = change.reason ?? (status === current.status ? current.statusReasonCode : null);
        if (reason === null || !reasonFits(engine, reason)) {
          throw new SagaError('SAGA.BAD_REASON', `${status} needs a reason of ${engine}'s`);
        }
      } else if (change.reason !== undefined) {
        throw new SagaError('SAGA.BAD_REASON', `${status} says nothing`);
      }
      if (change.at < current.startedAt) throw new SagaError('SAGA.CLOCK', 'before the start');
      const deadline = change.deadlineAt === undefined ? current.deadlineAt : change.deadlineAt;
      if (deadline !== null && deadline <= current.startedAt) {
        throw new SagaError('SAGA.CLOCK', 'a deadline after the start');
      }
      const { rows } = await tx.query<SagaRow>(
        `UPDATE app.saga_instance
            SET current_step = $2, current_step_kind = $3, status = $4, status_reason_code = $5,
                deadline_at = $6, ended_at = $7
          WHERE saga_id = $1
          RETURNING ${SAGA_COLUMNS}`,
        [
          current.sagaId,
          step,
          kind,
          status,
          reason,
          deadline,
          isTerminal(status) ? change.at : null,
        ],
      );
      return toSaga(returned(rows));
    },

    async begin(tx, saga, stepName, input) {
      const current = await locked(tx, saga.sagaId);
      if (isTerminal(current.status)) {
        throw new SagaError('SAGA.TERMINAL', `${current.sagaRef} is ${current.status}`);
      }
      await stepKind(tx, current.sagaType, stepName);
      const { rows: last } = await tx.query<StepRow>(
        `SELECT ${STEP_COLUMNS} FROM app.saga_step WHERE saga_id = $1 AND step_name = $2
          ORDER BY step_attempt DESC LIMIT 1`,
        [current.sagaId, stepName],
      );
      const previous = last[0];
      if (previous?.outcome === 'pending') return { step: toStep(previous), resumed: true };
      const attempt = (previous?.step_attempt ?? 0) + 1;
      const { rows } = await tx.query<StepRow>(
        `INSERT INTO app.saga_step (saga_id, step_seq, step_name, outcome, idempotency_key,
           request, started_at, saga_type, saga_ref, step_attempt)
         SELECT $1, COALESCE(max(step_seq), 0) + 1, $2, 'pending', $3, $4::jsonb, $5, $6, $7, $8
           FROM app.saga_step WHERE saga_id = $1
         RETURNING ${STEP_COLUMNS}`,
        [
          current.sagaId,
          stepName,
          stepKeyOf(current.sagaRef, stepName, attempt),
          json(input.request),
          input.at,
          current.sagaType,
          current.sagaRef,
          attempt,
        ],
      );
      return { step: toStep(returned(rows)), resumed: false };
    },

    async decide(tx, step, input) {
      if (input.outcome === 'pending') throw new SagaError('SAGA.BAD_OUTCOME', 'decided once');
      if (input.outcome === 'succeeded') {
        if (input.reason !== undefined)
          throw new SagaError('SAGA.BAD_REASON', 'success says nothing');
      } else if (input.reason === undefined || !isReasonCode(input.reason)) {
        throw new SagaError('SAGA.BAD_REASON', `${input.outcome} says why`);
      }
      if (input.at < step.startedAt) throw new SagaError('SAGA.CLOCK', 'decided before begun');
      await locked(tx, step.sagaId);
      const { rows } = await tx.query<StepRow>(
        `UPDATE app.saga_step SET outcome = $3, reason_code = $4, response = $5::jsonb, ended_at = $6
          WHERE saga_id = $1 AND step_seq = $2 AND outcome = 'pending'
          RETURNING ${STEP_COLUMNS}`,
        [
          step.sagaId,
          step.stepSeq,
          input.outcome,
          input.reason ?? null,
          json(input.response),
          input.at,
        ],
      );
      if (rows[0] === undefined) {
        throw new SagaError('SAGA.STEP_DECIDED', `${step.sagaRef} step ${step.stepSeq.toString()}`);
      }
      return toStep(rows[0]);
    },

    async compensate(tx, saga, input) {
      if (!actorFits(engine, input.actor)) throw new SagaError('SAGA.BAD_ACTOR');
      if (!isReasonCode(input.reason)) throw new SagaError('SAGA.BAD_REASON', input.reason);
      const current = await locked(tx, saga.sagaId);
      const { rowCount: actions } = await tx.query(
        'SELECT 1 FROM app.compensation_action WHERE saga_type = $1 AND action = $2',
        [current.sagaType, input.action],
      );
      if (actions === 0) throw new SagaError('SAGA.UNKNOWN_ACTION', input.action);
      const { rowCount: steps } = await tx.query(
        'SELECT 1 FROM app.saga_step WHERE saga_id = $1 AND step_seq = $2',
        [current.sagaId, input.forStepSeq],
      );
      if (steps === 0) throw new SagaError('SAGA.NO_SUCH_STEP', input.forStepSeq.toString());
      return insertCompensation(tx, current, input, null);
    },

    async resolve(tx, saga, input) {
      if (!isPerson(input.actor)) throw new SagaError('SAGA.BAD_ACTOR', 'only a person resolves');
      if (!isReasonCode(input.reason)) throw new SagaError('SAGA.BAD_REASON', input.reason);
      const current = await locked(tx, saga.sagaId);
      const { rows } = await tx.query<CompensationRow>(
        `SELECT ${COMPENSATION_COLUMNS} FROM app.compensation_log
          WHERE compensation_id = $1 AND saga_id = $2`,
        [input.compensationId, current.sagaId],
      );
      const open = rows[0];
      if (open?.outcome !== 'manual_required') throw new SagaError('SAGA.NOT_AN_EXCEPTION');
      const { rowCount } = await tx.query(
        'SELECT 1 FROM app.compensation_log WHERE resolves_compensation_id = $1',
        [open.compensation_id],
      );
      if (rowCount !== 0) throw new SagaError('SAGA.ALREADY_RESOLVED');
      return insertCompensation(
        tx,
        current,
        { ...input, forStepSeq: open.for_step_seq, action: open.action },
        open.compensation_id,
      );
    },

    get: (db, sagaId) => oneSaga(db, 'saga_id = $2', [sagaId]),
    lock: (tx, sagaId) => oneSaga(tx, 'saga_id = $2 FOR NO KEY UPDATE', [sagaId]),
    byRef: (db, sagaRef) => oneSaga(db, 'saga_ref = $2', [sagaRef]),
    byKey,

    async steps(db, sagaId) {
      const { rows } = await db.query<StepRow>(
        `SELECT ${STEP_COLUMNS} FROM app.saga_step WHERE saga_id = $1 ORDER BY step_seq`,
        [sagaId],
      );
      return rows.map(toStep);
    },

    async exceptions(db) {
      const { rows } = await db.query<{
        compensation_id: Uuid;
        saga_ref: string;
        saga_type: string;
        business_key: string;
        for_step_seq: number;
        action: string;
        reason_code: string;
        recorded_at: Date;
      }>(
        `SELECT compensation_id, saga_ref, saga_type, business_key, for_step_seq, action,
                reason_code, recorded_at
           FROM app.exception_queue ORDER BY recorded_at, compensation_id`,
      );
      return rows.map((row) => ({
        compensationId: row.compensation_id,
        sagaRef: row.saga_ref,
        sagaType: row.saga_type,
        businessKey: row.business_key,
        forStepSeq: row.for_step_seq,
        action: row.action,
        reasonCode: row.reason_code,
        recordedAt: row.recorded_at,
      }));
    },

    async dueWithin(db, type, from, to) {
      const { rows } = await db.query<SagaRow>(
        `SELECT ${SAGA_COLUMNS} FROM app.saga_instance
          WHERE engine_id = $1 AND saga_type = $2
            AND status IN ('running', 'awaiting', 'compensating')
            AND deadline_at >= $3 AND deadline_at < $4
          ORDER BY deadline_at, saga_id`,
        [engine, type, from, to],
      );
      // The query keeps only open statuses and a deadline that is there.
      return rows.map((row) => toSaga(row) as OpenSaga);
    },
  };
}

async function insertCompensation(
  tx: Tx,
  saga: Saga,
  input: Omit<Compensate, 'outcome'> & { readonly outcome: CompensationOutcome },
  resolves: Uuid | null,
): Promise<Compensation> {
  const { rows } = await tx.query<CompensationRow>(
    `INSERT INTO app.compensation_log (compensation_id, saga_id, for_step_seq, action, reason_code,
       outcome, actor, recorded_at, saga_type, resolves_compensation_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
     RETURNING ${COMPENSATION_COLUMNS}`,
    [
      newUuidV7(input.at),
      saga.sagaId,
      input.forStepSeq,
      input.action,
      input.reason,
      input.outcome,
      input.actor,
      input.at,
      saga.sagaType,
      resolves,
    ],
  );
  return toCompensation(returned(rows));
}
