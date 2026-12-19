import { writeAudit, type Change } from '@kalakar/audit';
import { transaction, type Tx } from '@kalakar/db';
import { chainHash, ErasureCompleted, ErasureRequested, ExportCompleted } from '@kalakar/events';
import { newId, newUuidV7, toDisplayId, type Id } from '@kalakar/ids';
import { writeOutbox } from '@kalakar/outbox';
import type { Authority } from '@kalakar/permissions';
import type {
  LodgeInput,
  Lodged,
  RequestState,
  RequestType,
  RightsRequest,
  ScopeLine,
  Subject,
} from '@kalakar/privacy';
import { open } from '../domain/crypto.js';
import { VaultError } from '../domain/errors.js';
import { FORM, nowOf, SERVICE, type VaultDeps } from './deps.js';
import { lockPerson, toPrincipal, type Principal, type PrincipalRow } from './people.js';

const TOPIC = 'kalakar.platform.privacy.v1';

/**
 * Takes in a request (DM-01 §09). `dueAt` is given by the person lodging it: no source fixes the
 * number of days, and none is invented (plan §B14). An erasure stops new values for the person at
 * once, so that its scope cannot grow while it waits.
 */
export async function lodge(
  deps: VaultDeps,
  authority: Authority,
  input: LodgeInput,
): Promise<Lodged> {
  const now = nowOf(deps);
  if (input.receivedAt > now || input.dueAt <= input.receivedAt) {
    throw new VaultError('PRIVACY.BAD_VALUE', 'dates');
  }
  const id = newId('dsar', now);
  const requestRef = toDisplayId('dsar', id);
  const alsoHeldAs = await transaction(deps.pool, { isolation: 'READ COMMITTED' }, async (tx) => {
    const principal = await lockPerson(tx, input.subject);
    if (principal === null) throw new VaultError('PRIVACY.UNKNOWN_PERSON');
    if (principal.status !== 'active') {
      throw new VaultError(
        principal.status === 'erased' ? 'PRIVACY.ERASED' : 'PRIVACY.ERASURE_PENDING',
      );
    }
    if (principal.isSynthetic !== authority.context.isSynthetic) {
      throw new VaultError('PRIVACY.SYNTHETIC_MISMATCH');
    }
    const erasure = input.type === 'erasure';
    await tx.query(
      `INSERT INTO app.rights_request
         (rights_request_id, display_id, principal_id, request_type, requires_dual_control,
          requested_by, received_at, due_at, is_synthetic)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        id,
        requestRef,
        principal.principalId,
        input.type,
        erasure,
        authority.context.actor,
        input.receivedAt,
        input.dueAt,
        principal.isSynthetic,
      ],
    );
    await auditRequest(tx, authority, requestRef, 'lodged', {
      kind: 'create',
      after: {
        request_type: input.type,
        state: 'received',
        due_at: input.dueAt.toISOString(),
      },
    });
    if (erasure) {
      await setStatus(tx, authority, principal, 'erasure_pending', 'PRIVACY.ERASURE_REQUESTED');
      // Before approval, on purpose: a refused erasure is on the record too (DM-01 §13).
      await writeOutbox(
        tx,
        FORM,
        TOPIC,
        ErasureRequested.create({
          aggregateId: toDisplayId('principal', principal.principalId),
          context: authority.context,
          payload: { ...subjectFields(principal, input.subject), request_ref: requestRef },
        }),
      );
    }
    return sharingContact(tx, principal.principalId);
  });
  return { requestRef, alsoHeldAs };
}

/**
 * Works out what an erasure would destroy, what it would keep and until when: one line per key the
 * person has. A line that keeps something names the date and the ground, or cannot be written.
 */
export async function assessScope(
  deps: VaultDeps,
  authority: Authority,
  requestRef: string,
): Promise<RightsRequest> {
  const now = nowOf(deps);
  await transaction(deps.pool, { isolation: 'READ COMMITTED' }, async (tx) => {
    const request = await lockRequest(tx, requestRef, ['received']);
    await tx.query(
      `INSERT INTO app.rights_request_scope
         (scope_line_id, rights_request_id, retention_class, disposition, token_count,
          carve_out_basis, shred_not_before)
       SELECT gen.id::uuid, $1, d.retention_class,
              CASE WHEN $4 <> 'erasure' THEN 'not_applicable'
                   WHEN b.shred_not_before > $3::date THEN 'shred_deferred'
                   ELSE 'shred_now' END,
              (SELECT count(DISTINCT m.token) FROM app.token_mapping m
                WHERE m.principal_id = d.principal_id AND m.dek_id = d.dek_id),
              CASE WHEN $4 = 'erasure' AND b.shred_not_before > $3::date
                   THEN r.statutory_basis END,
              CASE WHEN $4 = 'erasure' AND b.shred_not_before > $3::date
                   THEN b.shred_not_before END
         FROM app.principal_dek d
         JOIN app.retention_class r USING (retention_class)
         LEFT JOIN app.retention_binding b
           ON b.principal_id = d.principal_id AND b.retention_class = d.retention_class
          AND b.state IN ('running', 'due')
         JOIN unnest($5::text[], $6::text[]) AS gen (retention_class, id)
           ON gen.retention_class = d.retention_class
        WHERE d.principal_id = $2 AND d.status = 'active'`,
      [
        request.id,
        request.principalId,
        istDate(now),
        request.type,
        ...(await scopeIds(tx, request.principalId)),
      ],
    );
    const next = request.type === 'erasure' ? 'awaiting_approval' : 'scope_assessed';
    await tx.query(
      `UPDATE app.rights_request SET state = $2, scope_assessed_at = $3
        WHERE rights_request_id = $1`,
      [request.id, next, now],
    );
    await auditRequest(tx, authority, requestRef, 'scope_assessed', {
      kind: 'update',
      before: { state: 'received' },
      after: { state: next },
    });
  });
  return read(deps, requestRef);
}

// A closure can extend retention after assessment. An earlier scope must never authorise
// destruction under the new floor. The person lock serialises this with the closure consumer.
async function checkFloor(tx: Tx, request: LockedRequest, now: Date): Promise<void> {
  const { rowCount } = await tx.query(
    `SELECT 1 FROM app.rights_request_scope s
    JOIN app.retention_binding b ON b.principal_id=$1 AND b.retention_class=s.retention_class
   WHERE s.rights_request_id=$2 AND b.state IN ('running','due')
     AND b.shred_not_before > $3::date
     AND (s.shred_not_before IS NULL OR b.shred_not_before > s.shred_not_before)`,
    [request.principalId, request.id, istDate(now)],
  );
  if (rowCount !== 0) throw new VaultError('PRIVACY.WRONG_STATE', 'scope is out of date');
}

/** The second person's approval of an erasure. The database refuses the requester here too. */
export async function approve(
  deps: VaultDeps,
  authority: Authority,
  requestRef: string,
): Promise<void> {
  const now = nowOf(deps);
  await transaction(deps.pool, { isolation: 'READ COMMITTED' }, async (tx) => {
    const request = await lockRequest(tx, requestRef, ['awaiting_approval']);
    if (request.requestedBy === authority.context.actor) {
      throw new VaultError('PRIVACY.SAME_PERSON');
    }
    if (request.approvedBy !== null) throw new VaultError('PRIVACY.WRONG_STATE', 'approved');
    await checkFloor(tx, request, now);
    await tx.query(
      `UPDATE app.rights_request SET approved_by = $2, approved_at = $3
        WHERE rights_request_id = $1`,
      [request.id, authority.context.actor, now],
    );
    await auditRequest(tx, authority, requestRef, 'approved', {
      kind: 'update',
      before: { approved_by_id: null },
      after: { approved_by_id: authority.context.actor },
    });
  });
}

/** Ends a request without doing what it asks. An erasure's person can be given values again. */
export async function close(
  deps: VaultDeps,
  authority: Authority,
  input: {
    readonly requestRef: string;
    readonly outcome: 'rejected' | 'withdrawn' | 'failed';
    readonly reasonCode: string;
  },
): Promise<void> {
  await transaction(deps.pool, { isolation: 'READ COMMITTED' }, async (tx) => {
    const request = await lockRequest(tx, input.requestRef, [
      'received',
      'scope_assessed',
      'awaiting_approval',
    ]);
    await tx.query(
      `UPDATE app.rights_request SET state = $2, state_reason_code = $3
        WHERE rights_request_id = $1`,
      [request.id, input.outcome, input.reasonCode],
    );
    await auditRequest(tx, authority, input.requestRef, input.outcome, {
      kind: 'update',
      before: { state: request.state, state_reason_code: null },
      after: { state: input.outcome, state_reason_code: input.reasonCode },
    });
    if (request.type === 'erasure') {
      await setStatus(tx, authority, request.principal, 'active', null);
    }
  });
}

/** Completes an export or a correction that a person has worked by hand (plan §B11). */
export async function complete(
  deps: VaultDeps,
  authority: Authority,
  requestRef: string,
): Promise<void> {
  const now = nowOf(deps);
  await transaction(deps.pool, { isolation: 'READ COMMITTED' }, async (tx) => {
    const request = await lockRequest(tx, requestRef, ['scope_assessed', 'executing']);
    if (request.type === 'erasure') throw new VaultError('PRIVACY.WRONG_STATE', 'erasure');
    await tx.query(
      `UPDATE app.rights_request SET state = 'completed', completed_at = $2
        WHERE rights_request_id = $1`,
      [request.id, now],
    );
    await auditRequest(tx, authority, requestRef, 'completed', {
      kind: 'update',
      before: { state: request.state },
      after: { state: 'completed' },
    });
    if (request.type === 'access_export') {
      await writeOutbox(
        tx,
        FORM,
        TOPIC,
        ExportCompleted.create({
          aggregateId: toDisplayId('principal', request.principalId),
          context: authority.context,
          payload: {
            ...subjectFields(request.principal, request.subject),
            request_ref: requestRef,
            artefact_expires_at: null,
          },
        }),
      );
    }
  });
}

/**
 * Carries out an approved erasure (DM-01 §07): the suppression digests are recorded in SVC-15 first,
 * and only then are keys destroyed, each with its tombstone, in one serialisable transaction. Run
 * again after a crash, it goes on from where it stopped.
 */
export async function execute(
  deps: VaultDeps,
  authority: Authority,
  requestRef: string,
): Promise<RightsRequest> {
  const { suppression } = deps;
  if (suppression === undefined) throw new VaultError('PRIVACY.SUPPRESSION_UNAVAILABLE');
  const current = await read(deps, requestRef);
  if (current.type !== 'erasure' || current.approvedBy === null) {
    throw new VaultError('PRIVACY.WRONG_STATE');
  }
  if (current.state === 'awaiting_approval') {
    // Avoid even suppression on a scope already known to be stale. Check again under lock
    // before destruction because a closure could arrive during the call.
    await transaction(deps.pool, { isolation: 'READ COMMITTED' }, async (tx) => {
      const assessed = await lockRequest(tx, requestRef, ['awaiting_approval']);
      await checkFloor(tx, assessed, nowOf(deps));
    });
    // Outside any transaction: it is a call to another service.
    await suppression.record({
      requestRef,
      contacts: await suppressionDigests(deps, suppression.pepperArn, current),
    });
  } else if (current.state !== 'executing') throw new VaultError('PRIVACY.WRONG_STATE');

  // Record suppression and carry out the approved scope atomically. A stale assessment
  // rolls back to awaiting approval so the request can be closed and assessed afresh.
  await transaction(deps.pool, { isolation: 'SERIALIZABLE' }, async (tx) => {
    const request = await lockRequest(tx, requestRef, ['awaiting_approval', 'executing']);
    if (request.state === 'awaiting_approval') {
      const now = nowOf(deps);
      await tx.query(
        `UPDATE app.rights_request SET state = 'executing', suppression_recorded_at = $2
          WHERE rights_request_id = $1`,
        [request.id, now],
      );
      await auditRequest(tx, authority, requestRef, 'executing', {
        kind: 'update',
        before: { state: 'awaiting_approval' },
        after: { state: 'executing' },
      });
    }
    await destroyKeys(tx, deps, authority, requestRef);
  });
  return read(deps, requestRef);
}

export async function read(deps: VaultDeps, requestRef: string): Promise<RightsRequest> {
  const { rows } = await deps.pool.query<RequestRow & { received_at: Date; due_at: Date }>(
    `SELECT r.*, p.subject_type, p.subject_ref, p.status
       FROM app.rights_request r JOIN app.principal p USING (principal_id)
      WHERE r.display_id = $1`,
    [requestRef],
  );
  const [row] = rows;
  if (row === undefined) throw new VaultError('PRIVACY.UNKNOWN_REQUEST');
  const { rows: scope } = await deps.pool.query<{
    retention_class: string;
    disposition: ScopeLine['disposition'];
    token_count: bigint;
    carve_out_basis: string | null;
    shred_not_before: string | null;
    executed_at: Date | null;
  }>(
    `SELECT retention_class, disposition, token_count, carve_out_basis, shred_not_before, executed_at
       FROM app.rights_request_scope WHERE rights_request_id = $1 ORDER BY retention_class`,
    [row.rights_request_id],
  );
  return {
    requestRef,
    subject: { type: row.subject_type, ref: row.subject_ref },
    type: row.request_type,
    state: row.state,
    requestedBy: row.requested_by,
    approvedBy: row.approved_by,
    receivedAt: row.received_at,
    dueAt: row.due_at,
    scope: scope.map((line) => ({
      retentionClass: line.retention_class,
      disposition: line.disposition,
      tokenCount: Number(line.token_count),
      basis: line.carve_out_basis,
      shredNotBefore: line.shred_not_before,
      executedAt: line.executed_at,
    })),
  };
}

/** Open requests, the soonest due first: the deadline is a column, not a habit (DM-01 §16). */
export async function openRequests(deps: VaultDeps): Promise<readonly RightsRequest[]> {
  const { rows } = await deps.pool.query<{ display_id: string }>(
    `SELECT display_id FROM app.rights_request
      WHERE state NOT IN ('completed', 'rejected', 'withdrawn', 'failed')
      ORDER BY due_at, display_id`,
  );
  return Promise.all(rows.map(({ display_id }) => read(deps, display_id)));
}

async function destroyKeys(
  tx: Tx,
  deps: VaultDeps,
  authority: Authority,
  requestRef: string,
): Promise<void> {
  const now = nowOf(deps);
  const request = await lockRequest(tx, requestRef, ['executing']);
  const { approvedBy } = request;
  if (approvedBy === null) throw new VaultError('PRIVACY.WRONG_STATE');
  await checkFloor(tx, request, now);
  // The lock order of DM-01 §14: the person (with the request), then their keys in key order.
  const { rows: keys } = await tx.query<{
    dek_id: string;
    retention_class: string;
    scope_line_id: string;
    disposition: string;
    token_count: bigint;
    shred_not_before: string | null;
  }>(
    `SELECT d.dek_id, d.retention_class, s.scope_line_id, s.disposition, s.token_count,
            s.shred_not_before
       FROM app.principal_dek d
       JOIN app.rights_request_scope s
         ON s.rights_request_id = $2 AND s.retention_class = d.retention_class
      WHERE d.principal_id = $1 AND d.status = 'active'
      ORDER BY d.dek_id FOR UPDATE OF d`,
    [request.principalId, request.id],
  );
  const { rows: unassessed } = await tx.query(
    `SELECT 1 FROM app.principal_dek d
      WHERE d.principal_id = $1 AND d.status = 'active'
        AND NOT EXISTS (SELECT 1 FROM app.rights_request_scope s
                         WHERE s.rights_request_id = $2
                           AND s.retention_class = d.retention_class)`,
    [request.principalId, request.id],
  );
  // A key made after the scope was assessed would survive silently (DM-01 §03).
  if (unassessed.length > 0) throw new VaultError('PRIVACY.WRONG_STATE', 'scope is out of date');

  const shred = keys.filter((key) => key.disposition === 'shred_now');
  const deferred = keys.filter((key) => key.disposition === 'shred_deferred');
  const tokens = await tokensUnder(
    tx,
    request.principalId,
    shred.map((key) => key.dek_id),
  );
  for (const key of shred) {
    const count = tokens.filter((token) => token.dekId === key.dek_id).length;
    if (BigInt(count) !== key.token_count) {
      throw new VaultError('PRIVACY.WRONG_STATE', 'scope is out of date');
    }
    await tx.query(
      `UPDATE app.principal_dek
          SET wrapped_dek = NULL, status = 'destroyed', destroyed_at = $2,
              status_reason_code = 'PRIVACY.ERASURE_APPROVED'
        WHERE dek_id = $1`,
      [key.dek_id, now],
    );
    await writeTombstone(tx, {
      principal: request.principal,
      retentionClass: key.retention_class,
      dekId: key.dek_id,
      requestId: request.id,
      tokens: count,
      requestedBy: request.requestedBy,
      approvedBy,
      at: now,
    });
  }
  for (const key of deferred) {
    await tx.query(`UPDATE app.principal_dek SET shred_not_before = $2 WHERE dek_id = $1`, [
      key.dek_id,
      key.shred_not_before,
    ]);
    // The clock may only be extended, never shortened (DM-01 §12).
    await tx.query(
      `INSERT INTO app.retention_binding
         (binding_id, principal_id, retention_class, clock_started_at, shred_not_before, origin,
          origin_ref)
       VALUES ($1, $2, $3, $4, $5, 'erasure_carve_out', $6)
       ON CONFLICT (principal_id, retention_class) DO UPDATE
         SET shred_not_before =
               greatest(app.retention_binding.shred_not_before, EXCLUDED.shred_not_before),
             origin = 'erasure_carve_out', origin_ref = EXCLUDED.origin_ref`,
      [
        newUuidV7(now),
        request.principalId,
        key.retention_class,
        now,
        key.shred_not_before,
        request.id,
      ],
    );
  }
  await tx.query(
    `UPDATE app.rights_request_scope SET executed_at = $2
      WHERE scope_line_id = ANY($1::uuid[])`,
    [shred.map((key) => key.scope_line_id), now],
  );
  await tx.query(
    `UPDATE app.rights_request SET state = 'completed', completed_at = $2
      WHERE rights_request_id = $1`,
    [request.id, now],
  );
  await setStatus(tx, authority, request.principal, 'erased', 'PRIVACY.ERASURE_APPROVED');
  await auditRequest(tx, authority, requestRef, 'completed', {
    kind: 'update',
    before: { state: 'executing' },
    after: { state: 'completed' },
  });
  await writeOutbox(
    tx,
    FORM,
    TOPIC,
    ErasureCompleted.create({
      aggregateId: toDisplayId('principal', request.principalId),
      context: authority.context,
      payload: {
        ...subjectFields(request.principal, request.subject),
        request_ref: requestRef,
        retention_classes: shred.map((key) => key.retention_class).toSorted(),
        tokens: tokens.map(({ token }) => token).toSorted(),
        carve_outs: deferred.map((key) => ({
          retention_class: key.retention_class,
          shred_not_before: key.shred_not_before ?? '',
        })),
      },
    }),
  );
}

async function writeTombstone(
  tx: Tx,
  t: {
    readonly principal: Principal;
    readonly retentionClass: string;
    readonly dekId: string;
    readonly requestId: string;
    readonly tokens: number;
    readonly requestedBy: string;
    readonly approvedBy: string;
    readonly at: Date;
  },
): Promise<void> {
  const reason = 'PRIVACY.ERASURE_APPROVED';
  const { rows } = await tx.query<{ tombstone_seq: bigint; row_hash: Buffer }>(
    `SELECT tombstone_seq, row_hash FROM app.erasure_tombstone
      ORDER BY tombstone_seq DESC LIMIT 1`,
  );
  const last = rows[0];
  const id = newUuidV7(t.at);
  const seq = (last?.tombstone_seq ?? 0n) + 1n;
  const hash = chainHash(last?.row_hash ?? null, [
    id,
    t.principal.principalId,
    t.retentionClass,
    t.dekId,
    t.requestId,
    t.tokens,
    t.requestedBy,
    t.approvedBy,
    reason,
    seq,
    t.principal.isSynthetic,
    t.at,
  ]);
  await tx.query(
    `INSERT INTO app.erasure_tombstone
       (tombstone_id, principal_id, retention_class, dek_id, rights_request_id, tokens_shredded,
        requested_by, approved_by, reason_code, prev_row_hash, row_hash, tombstone_seq,
        is_synthetic, destroyed_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
    [
      id,
      t.principal.principalId,
      t.retentionClass,
      t.dekId,
      t.requestId,
      t.tokens,
      t.requestedBy,
      t.approvedBy,
      reason,
      last?.row_hash ?? null,
      hash,
      seq.toString(),
      t.principal.isSynthetic,
      t.at,
    ],
  );
}

/** The person's phones and emails as suppression digests, computed while their key still exists. */
async function suppressionDigests(
  deps: VaultDeps,
  pepperArn: string,
  request: RightsRequest,
): Promise<{ kind: 'phone' | 'email'; digest: Buffer }[]> {
  const { rows } = await deps.pool.query<{
    token: string;
    principal_id: string;
    mapping_version: number;
    token_class: string;
    retention_class: string;
    ciphertext: Buffer;
    nonce: Buffer;
    auth_tag: Buffer;
    wrapped_dek: Buffer;
    kms_key_arn: string;
  }>(
    `SELECT DISTINCT ON (m.token) m.token, m.principal_id, m.mapping_version, m.token_class, m.retention_class,
            m.ciphertext, m.nonce, m.auth_tag, d.wrapped_dek, c.kms_key_arn
       FROM app.token_mapping m
       JOIN app.principal_dek d ON d.dek_id = m.dek_id AND d.status = 'active'
       JOIN app.cmk_register c ON c.cmk_id = d.cmk_id
      WHERE m.principal_id = (SELECT principal_id FROM app.rights_request WHERE display_id = $1)
        AND m.token_class IN ('phone', 'email')
      ORDER BY m.token, m.mapping_version DESC`,
    [request.requestRef],
  );
  const digests = new Map<string, { kind: 'phone' | 'email'; digest: Buffer }>();
  for (const row of rows) {
    const context = {
      principalId: row.principal_id,
      retentionClass: row.retention_class,
    };
    const key = await deps.keys.unwrap(row.kms_key_arn, row.wrapped_dek, context);
    try {
      const text = open(
        key,
        { ciphertext: row.ciphertext, nonce: row.nonce, authTag: row.auth_tag },
        {
          ...context,
          token: row.token,
          version: row.mapping_version,
          tokenClass: row.token_class,
        },
      );
      const digest = await deps.keys.mac(pepperArn, Buffer.from(text, 'utf8'));
      const kind = row.token_class === 'phone' ? 'phone' : 'email';
      digests.set(`${kind}:${digest.toString('hex')}`, { kind, digest });
    } finally {
      key.fill(0);
    }
  }
  return [...digests.values()];
}

interface RequestRow extends Record<string, unknown> {
  rights_request_id: string;
  display_id: string;
  principal_id: string;
  request_type: RequestType;
  state: RequestState;
  requested_by: string;
  approved_by: string | null;
  is_synthetic: boolean;
  subject_type: Subject['type'];
  subject_ref: Subject['ref'];
  status: Principal['status'];
}

interface LockedRequest {
  readonly id: string;
  readonly principalId: Id<'principal'>;
  readonly principal: Principal;
  readonly subject: Subject;
  readonly type: RequestType;
  readonly state: RequestState;
  readonly requestedBy: string;
  readonly approvedBy: string | null;
}

/** Locks the person and then their request, in that order, and checks the state. */
async function lockRequest(
  tx: Tx,
  requestRef: string,
  states: readonly RequestState[],
): Promise<LockedRequest> {
  const { rows: people } = await tx.query<
    PrincipalRow & { subject_type: Subject['type']; subject_ref: Subject['ref'] }
  >(
    `SELECT principal_id, status, is_synthetic, subject_type, subject_ref FROM app.principal
      WHERE principal_id = (SELECT principal_id FROM app.rights_request WHERE display_id = $1)
        FOR NO KEY UPDATE`,
    [requestRef],
  );
  const { rows } = await tx.query<RequestRow>(
    `SELECT * FROM app.rights_request WHERE display_id = $1 FOR UPDATE`,
    [requestRef],
  );
  const [row] = rows;
  const [person] = people;
  if (row === undefined || person === undefined) throw new VaultError('PRIVACY.UNKNOWN_REQUEST');
  if (!states.includes(row.state)) throw new VaultError('PRIVACY.WRONG_STATE', row.state);
  const principal = toPrincipal(person);
  return {
    id: row.rights_request_id,
    principalId: principal.principalId,
    principal,
    subject: { type: person.subject_type, ref: person.subject_ref },
    type: row.request_type,
    state: row.state,
    requestedBy: row.requested_by,
    approvedBy: row.approved_by,
  };
}

async function setStatus(
  tx: Tx,
  authority: Authority,
  principal: Principal,
  to: Principal['status'],
  reason: string | null,
): Promise<void> {
  if (principal.status === to) return;
  await tx.query(
    `UPDATE app.principal SET status = $2, status_reason_code = $3 WHERE principal_id = $1`,
    [principal.principalId, to, reason],
  );
  await writeAudit(tx, FORM, {
    ...authority,
    serviceId: SERVICE,
    entityType: 'principal',
    entityId: toDisplayId('principal', principal.principalId),
    action: 'status_changed',
    change: { kind: 'update', before: { status: principal.status }, after: { status: to } },
  });
}

async function auditRequest(
  tx: Tx,
  authority: Authority,
  requestRef: string,
  action: string,
  change: Change,
): Promise<void> {
  await writeAudit(tx, FORM, {
    ...authority,
    serviceId: SERVICE,
    entityType: 'rights_request',
    entityId: requestRef,
    action,
    change,
  });
}

async function sharingContact(tx: Tx, principalId: string): Promise<Subject[]> {
  const { rows } = await tx.query<{ subject_type: Subject['type']; subject_ref: Subject['ref'] }>(
    `SELECT DISTINCT p.subject_type, p.subject_ref
       FROM app.token_mapping mine
       JOIN app.token_mapping theirs
         ON theirs.bidx = mine.bidx AND theirs.token_class = mine.token_class
        AND theirs.principal_id <> mine.principal_id
       JOIN app.principal p ON p.principal_id = theirs.principal_id
      WHERE mine.principal_id = $1 AND mine.token_class IN ('phone', 'email')
        AND mine.bidx IS NOT NULL AND p.status <> 'erased'
      ORDER BY 1, 2`,
    [principalId],
  );
  return rows.map((row) => ({ type: row.subject_type, ref: row.subject_ref }));
}

async function tokensUnder(
  tx: Tx,
  principalId: string,
  dekIds: readonly string[],
): Promise<{ token: string; dekId: string }[]> {
  const { rows } = await tx.query<{ token: string; dek_id: string }>(
    `SELECT DISTINCT token, dek_id FROM app.token_mapping
      WHERE principal_id = $1 AND dek_id = ANY($2::uuid[])`,
    [principalId, [...dekIds]],
  );
  return rows.map((row) => ({ token: row.token, dekId: row.dek_id }));
}

async function scopeIds(tx: Tx, principalId: string): Promise<[string[], string[]]> {
  const { rows } = await tx.query<{ retention_class: string }>(
    `SELECT retention_class FROM app.principal_dek
      WHERE principal_id = $1 AND status = 'active'`,
    [principalId],
  );
  return [rows.map((row) => row.retention_class), rows.map(() => newUuidV7())];
}

const subjectFields = (principal: Principal, subject: Subject) => ({
  principal_id: principal.principalId,
  subject_type: subject.type,
  subject_ref: subject.ref,
});

/** The India calendar day of an instant (DM-00 §07). */
function istDate(at: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(at);
}
