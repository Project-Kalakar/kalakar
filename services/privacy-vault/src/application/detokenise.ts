import { transaction, type Tx } from '@kalakar/db';
import { isDisplayId, newUuidV7 } from '@kalakar/ids';
import type { Authority, Decision } from '@kalakar/permissions';
import {
  Personal,
  redactText,
  type DenialReason,
  type Detokenised,
  type DetokeniseRequest,
} from '@kalakar/privacy';
import { open } from '../domain/crypto.js';
import { VaultError } from '../domain/errors.js';
import type { VaultDeps } from './deps.js';
import { latest, mayRead, type LatestMapping } from './tokens.js';

const PERMISSION = 'privacy.token.detokenize';

/**
 * Reads one value back (DM-01 §10): for a service with a grant, for a person with the permission who
 * has just re-authenticated, for a stated reason. Every call is logged, whatever its outcome, and a
 * value's log row is written in the transaction that reads it: no row, no value.
 *
 * There is no bulk form, on purpose.
 */
export async function detokenise(
  deps: VaultDeps,
  service: string,
  request: DetokeniseRequest,
): Promise<Detokenised> {
  const { caller, purpose } = request;
  // The reason is kept for good, so it may not hold a personal value itself.
  if (purpose.trim().length < 3 || purpose.length > 120 || redactText(purpose) !== purpose) {
    throw new VaultError('PRIVACY.BAD_PURPOSE');
  }
  const found = await latest(deps, request.token);
  const attempt: Attempt = { service, request, found };
  if (found === null) return refuse(deps, attempt, 'PRIVACY.UNKNOWN_TOKEN');
  if (!(await mayRead(deps, service, found))) return refuse(deps, attempt, 'PRIVACY.NO_GRANT');
  // Learning that a person is gone reveals nothing about them and needs no elevation (DM-01 §10).
  if (found.wrapped === null) return withhold(deps, attempt);

  // Asked of SVC-01 outside any transaction. No answer is no permission.
  const decision = await deps.access().evaluate({ caller, permission: PERMISSION });
  if (decision.kind !== 'permit') return refuse(deps, attempt, reasonFor(decision));
  const { authority } = decision;
  if (authority.context.actor !== caller.actor || authority.permissionUsed !== PERMISSION) {
    return refuse(deps, attempt, 'PRIVACY.NO_PERMISSION');
  }
  if (authority.elevation.kind === 'none' || authority.elevatedAt === undefined) {
    return refuse(deps, attempt, 'PRIVACY.NO_STEP_UP');
  }

  const key = await deps.keys.unwrap(found.arn, found.wrapped, found);
  try {
    const value = open(key, found, { ...found, token: request.token });
    const read = await transaction(deps.pool, { isolation: 'READ COMMITTED' }, async (tx) => {
      // Holds off an erasure until this read is on record, and sees one that has just happened.
      const { rows } = await tx.query<{ status: string }>(
        `SELECT status FROM app.principal_dek WHERE dek_id = $1 FOR SHARE`,
        [found.dekId],
      );
      const alive = rows[0]?.status === 'active';
      await (alive
        ? log(tx, attempt, { outcome: 'value', reason: null, authority })
        : log(tx, attempt, { outcome: 'withheld_erased', reason: null, authority: null }));
      return alive;
    });
    return read ? { kind: 'value', value: Personal.of(value) } : { kind: 'withheld_erased' };
  } finally {
    key.fill(0);
  }
}

interface Attempt {
  readonly service: string;
  readonly request: DetokeniseRequest;
  readonly found: LatestMapping | null;
}

function reasonFor(decision: Exclude<Decision, { kind: 'permit' }>): DenialReason {
  return decision.kind === 'step_up_required' ? 'PRIVACY.NO_STEP_UP' : 'PRIVACY.NO_PERMISSION';
}

async function refuse(
  deps: VaultDeps,
  attempt: Attempt,
  reason: DenialReason,
): Promise<Detokenised> {
  await transaction(deps.pool, { isolation: 'READ COMMITTED' }, (tx) =>
    log(tx, attempt, { outcome: 'not_permitted', reason, authority: null }),
  );
  return { kind: 'not_permitted', reason };
}

async function withhold(deps: VaultDeps, attempt: Attempt): Promise<Detokenised> {
  await transaction(deps.pool, { isolation: 'READ COMMITTED' }, (tx) =>
    log(tx, attempt, { outcome: 'withheld_erased', reason: null, authority: null }),
  );
  return { kind: 'withheld_erased' };
}

async function log(
  tx: Tx,
  { service, request, found }: Attempt,
  result: {
    readonly outcome: 'value' | 'withheld_erased' | 'not_permitted';
    readonly reason: DenialReason | null;
    readonly authority: Authority | null;
  },
): Promise<void> {
  const { caller } = request;
  await tx.query(
    `INSERT INTO app.detokenisation_log
       (detokenisation_id, token, principal_id, token_class, outcome, denial_reason_code, actor,
        on_behalf_of, permission_used, elevation, step_up_at, calling_service, purpose_stated,
        correlation_id, is_synthetic)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
    [
      newUuidV7(),
      // Something that is not a token may be a value passed by mistake: it is not kept.
      isDisplayId('tok', request.token) ? request.token : 'malformed',
      found?.principalId ?? null,
      found?.tokenClass ?? 'unknown',
      result.outcome,
      result.reason,
      caller.actor,
      caller.onBehalfOf,
      PERMISSION,
      result.authority?.elevation.kind ?? 'none',
      result.authority?.elevatedAt ?? null,
      service,
      request.purpose,
      caller.correlationId,
      found?.isSynthetic ?? false,
    ],
  );
}
