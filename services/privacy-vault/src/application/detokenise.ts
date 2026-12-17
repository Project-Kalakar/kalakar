import { transaction, type Tx } from '@kalakar/db';
import { fromDisplayId, isDisplayId, newUuidV7 } from '@kalakar/ids';
import type { Decision } from '@kalakar/permissions';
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
/** What a buyer holds to act on their own account (DM-02's BUYER role). */
const SELF_PERMISSION = 'account.self.manage';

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
  const { caller } = request;
  checkPurpose(request.purpose);
  const found = await latest(deps, request.token);
  const attempt: Attempt = { service, request, found, path: 'staff' };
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

  return reveal(deps, attempt, found, found.wrapped, {
    elevation: authority.elevation.kind,
    at: authority.elevatedAt,
    subject: null,
  });
}

/**
 * A buyer's read of their own value (DM-01 revision 1.3, decision 0101): their saved address, their
 * name. The caller must be the buyer the token's principal is, signed in now and acting for nobody
 * else; what proves it is SVC-01's live session, and the log names the subject and the instant they
 * signed in, as `subject_self`. The calling service still needs its grant for the class. The
 * database refuses a row whose subject is not the token's buyer, whatever this code believed.
 */
export async function readOwn(
  deps: VaultDeps,
  service: string,
  request: DetokeniseRequest,
): Promise<Detokenised> {
  const { caller } = request;
  checkPurpose(request.purpose);
  const found = await latest(deps, request.token);
  const attempt: Attempt = { service, request, found, path: 'self' };
  if (found === null) return refuse(deps, attempt, 'PRIVACY.UNKNOWN_TOKEN');
  if (!(await mayRead(deps, service, found))) return refuse(deps, attempt, 'PRIVACY.NO_GRANT');
  if (found.wrapped === null) return withhold(deps, attempt);

  const subject = await buyerOfPrincipal(deps, found.principalId);
  const self = isDisplayId('user', caller.actor) ? fromDisplayId('user', caller.actor) : null;
  if (caller.onBehalfOf !== null || subject === null || subject !== self) {
    return refuse(deps, attempt, 'PRIVACY.NOT_SUBJECT');
  }
  // Asked of SVC-01 outside any transaction: the session is live and the buyer still active.
  const decision = await deps.access().evaluate({ caller, permission: SELF_PERMISSION });
  if (decision.kind !== 'permit') return refuse(deps, attempt, 'PRIVACY.NO_PERMISSION');
  const { authority } = decision;
  if (
    authority.context.actor !== caller.actor ||
    authority.permissionUsed !== SELF_PERMISSION ||
    authority.signedInAt === undefined
  ) {
    return refuse(deps, attempt, 'PRIVACY.NO_PERMISSION');
  }
  return reveal(deps, attempt, found, found.wrapped, {
    elevation: 'subject_self',
    at: authority.signedInAt,
    subject,
  });
}

/** The reason is kept for good, so it may not hold a personal value itself. */
function checkPurpose(purpose: string): void {
  if (purpose.trim().length < 3 || purpose.length > 120 || redactText(purpose) !== purpose) {
    throw new VaultError('PRIVACY.BAD_PURPOSE');
  }
}

/** The buyer a principal is, by their account's ID; null for anyone who is not a buyer. */
async function buyerOfPrincipal(deps: VaultDeps, principalId: string): Promise<string | null> {
  const { rows } = await deps.pool.query<{ subject_ref: string }>(
    `SELECT subject_ref FROM app.principal WHERE principal_id = $1 AND subject_type = 'buyer'`,
    [principalId],
  );
  return rows[0]?.subject_ref ?? null;
}

interface Granted {
  readonly elevation: string;
  readonly at: Date | undefined;
  /** The buyer reading their own value, for `subject_self`; null for a staff read. */
  readonly subject: string | null;
}

/** Opens the value, and keeps it only if its log row is written in the same transaction. */
async function reveal(
  deps: VaultDeps,
  attempt: Attempt,
  found: LatestMapping,
  wrapped: Buffer,
  granted: Granted,
): Promise<Detokenised> {
  const key = await deps.keys.unwrap(found.arn, wrapped, found);
  try {
    const value = open(key, found, { ...found, token: attempt.request.token });
    const read = await transaction(deps.pool, { isolation: 'READ COMMITTED' }, async (tx) => {
      // Holds off an erasure until this read is on record, and sees one that has just happened.
      const { rows } = await tx.query<{ status: string }>(
        `SELECT status FROM app.principal_dek WHERE dek_id = $1 FOR SHARE`,
        [found.dekId],
      );
      const alive = rows[0]?.status === 'active';
      await (alive
        ? log(tx, attempt, { outcome: 'value', reason: null, granted })
        : log(tx, attempt, { outcome: 'withheld_erased', reason: null, granted: null }));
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
  /** A member of staff's read, or a buyer's of their own value: the permission it is logged under. */
  readonly path: 'staff' | 'self';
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
    log(tx, attempt, { outcome: 'not_permitted', reason, granted: null }),
  );
  return { kind: 'not_permitted', reason };
}

async function withhold(deps: VaultDeps, attempt: Attempt): Promise<Detokenised> {
  await transaction(deps.pool, { isolation: 'READ COMMITTED' }, (tx) =>
    log(tx, attempt, { outcome: 'withheld_erased', reason: null, granted: null }),
  );
  return { kind: 'withheld_erased' };
}

async function log(
  tx: Tx,
  { service, request, found, path }: Attempt,
  result: {
    readonly outcome: 'value' | 'withheld_erased' | 'not_permitted';
    readonly reason: DenialReason | null;
    readonly granted: Granted | null;
  },
): Promise<void> {
  const { caller } = request;
  await tx.query(
    `INSERT INTO app.detokenisation_log
       (detokenisation_id, token, principal_id, token_class, outcome, denial_reason_code, actor,
        on_behalf_of, permission_used, elevation, step_up_at, calling_service, purpose_stated,
        correlation_id, is_synthetic, self_subject_ref)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)`,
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
      path === 'self' ? SELF_PERMISSION : PERMISSION,
      result.granted?.elevation ?? 'none',
      result.granted?.at ?? null,
      service,
      request.purpose,
      caller.correlationId,
      found?.isSynthetic ?? false,
      result.granted?.subject ?? null,
    ],
  );
}
