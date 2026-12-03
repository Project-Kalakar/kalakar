import { writeAudit } from '@kalakar/audit';
import { transaction, type Tx } from '@kalakar/db';
import { isDisplayId, newId, newUuidV7, toDisplayId } from '@kalakar/ids';
import type { Authority } from '@kalakar/permissions';
import type { Personal, Subject, TokenClass, Tokenised, TokeniseRequest } from '@kalakar/privacy';
import { open, sameText, seal, type Sealed } from '../domain/crypto.js';
import { VaultError } from '../domain/errors.js';
import { normaliser } from '../domain/normalisers/index.js';
import { FORM, nowOf, SERVICE, type VaultDeps } from './deps.js';
import { lockOrRegister, type Principal } from './people.js';

/** What a class of value is, for one service: on which clock, and how it is prepared. */
interface ClassRule {
  readonly retentionClass: string;
  readonly clockStart: string;
  readonly normaliserName: string | null;
  readonly maxBytes: number;
}

/** A value ready to store: normalised where its class has a normaliser, with its search code. */
interface Prepared {
  readonly text: string;
  readonly bidx: Buffer | null;
  readonly pepperVersion: number | null;
  readonly normaliserVersion: number | null;
}

interface FreshDek {
  readonly dekId: string;
  readonly wrapped: Buffer;
  readonly cmkId: string;
}

/** The person's key for one clock, unwrapped in this process for the length of one call. */
interface HeldKey {
  readonly principalId: string;
  readonly dekId: string;
  readonly key: Buffer;
  /** Set when the key was just made and is not stored yet. */
  readonly fresh: FreshDek | null;
}

const ATTEMPTS = 5;

/**
 * Stores a value and gives its token (DM-01 §02). The same value for the same person and clock gives
 * the same token again. The retention class is not the caller's choice: it follows from the service
 * and the class of value.
 */
export async function tokenise(
  deps: VaultDeps,
  service: string,
  request: TokeniseRequest,
): Promise<Tokenised> {
  const { subject, authority } = request;
  refuseRealDataOnLocalKeys(deps, authority);
  const rule = await issueRule(deps, service, request.tokenClass);
  const prepared = await prepare(deps, rule, request.value);
  const now = nowOf(deps);

  // Keys are made and unwrapped outside the transaction (plan §B10). A person never seen before is
  // registered in one pass and given a key, bound to their ID, in the next. If another request made
  // the key meanwhile, that one is used and ours is thrown away unused.
  for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
    const held = await holdKey(deps, subject, rule.retentionClass);
    try {
      const token = await transaction(deps.pool, { isolation: 'READ COMMITTED' }, async (tx) => {
        const principal = await lockOrRegister(tx, subject, authority, now);
        refuseUnlessActive(principal);
        if (held?.principalId !== principal.principalId) return null;
        const dekId = await storedDek(tx, principal, rule.retentionClass, held.fresh, now);
        if (dekId !== held.dekId) return null;
        const given = { service, request, rule, prepared, principal, held, now };
        return (await findToken(tx, given)) ?? (await storeToken(tx, given));
      });
      if (token !== null) return { token, bidx: prepared.bidx };
    } finally {
      held?.key.fill(0);
    }
  }
  throw new VaultError('PRIVACY.KEYS_BUSY');
}

/** The search code of a contact point. Nothing is stored (decision 0022). */
export async function blindIndex(
  deps: VaultDeps,
  service: string,
  tokenClass: 'email' | 'phone',
  value: Personal,
): Promise<Buffer> {
  // The type already says so; a caller that ignores types does not get past here either.
  const identityLookup = service === 'SVC-01' && ['email', 'phone'].includes(tokenClass);
  const artisanLookup = service === 'SVC-02' && tokenClass === 'phone';
  if (!identityLookup && !artisanLookup) {
    throw new VaultError('PRIVACY.NO_GRANT', tokenClass);
  }
  const rule = await issueRule(deps, service, tokenClass);
  const { bidx } = await prepare(deps, rule, value);
  if (bidx === null) throw new VaultError('PRIVACY.NO_GRANT', tokenClass);
  return bidx;
}

/**
 * Corrects the value behind a token, for a person's correction request (DM-01 §05). The token stays,
 * so every holder reads the new value; the old version is kept. The service that issued the token
 * calls it, because it is the one that stores the new search code.
 */
export async function correct(
  deps: VaultDeps,
  service: string,
  input: {
    readonly token: string;
    readonly value: Personal;
    readonly requestRef: string;
    readonly authority: Authority;
  },
): Promise<Tokenised> {
  refuseRealDataOnLocalKeys(deps, input.authority);
  const found = await latest(deps, input.token);
  if (found?.issuedBy !== service) throw new VaultError('PRIVACY.NO_GRANT');
  const rule = await issueRule(deps, service, found.tokenClass);
  if (rule.retentionClass !== found.retentionClass) throw new VaultError('PRIVACY.NO_GRANT');
  const prepared = await prepare(deps, rule, input.value);
  if (found.wrapped === null) throw new VaultError('PRIVACY.ERASED');
  const key = await deps.keys.unwrap(found.arn, found.wrapped, found);
  const now = nowOf(deps);
  try {
    await transaction(deps.pool, { isolation: 'READ COMMITTED' }, async (tx) => {
      const { rows: people } = await tx.query<{
        status: Principal['status'];
        is_synthetic: boolean;
      }>(
        `SELECT status, is_synthetic FROM app.principal
          WHERE principal_id = $1 FOR NO KEY UPDATE`,
        [found.principalId],
      );
      const [person] = people;
      if (person === undefined) throw new VaultError('PRIVACY.UNKNOWN_PERSON');
      refuseUnlessActive(person);
      if (person.is_synthetic !== input.authority.context.isSynthetic) {
        throw new VaultError('PRIVACY.SYNTHETIC_MISMATCH');
      }
      const { rowCount } = await tx.query(
        `SELECT 1 FROM app.rights_request
          WHERE display_id = $1 AND principal_id = $2 AND request_type = 'correction'
            AND state IN ('scope_assessed', 'executing') FOR SHARE`,
        [input.requestRef, found.principalId],
      );
      if (rowCount !== 1) throw new VaultError('PRIVACY.WRONG_STATE', 'no correction request');
      const { rows } = await tx.query<{ v: number }>(
        `SELECT max(mapping_version) AS v FROM app.token_mapping WHERE token = $1`,
        [input.token],
      );
      const version = (rows[0]?.v ?? 0) + 1;
      await insertMapping(tx, {
        token: input.token,
        version,
        principalId: found.principalId,
        tokenClass: found.tokenClass,
        retentionClass: found.retentionClass,
        dekId: found.dekId,
        sealed: seal(key, prepared.text, { ...found, token: input.token, version }),
        prepared,
        service,
        reason: 'PRIVACY.CORRECTION_REQUESTED',
        isSynthetic: person.is_synthetic,
        now,
      });
      await writeAudit(tx, FORM, {
        ...input.authority,
        serviceId: SERVICE,
        entityType: 'vault_token',
        entityId: input.token,
        action: 'corrected',
        change: {
          kind: 'update',
          before: { mapping_version: (version - 1).toString() },
          after: { mapping_version: version.toString() },
        },
      });
    });
  } finally {
    key.fill(0);
  }
  return { token: input.token, bidx: prepared.bidx };
}

/** The current version of a token, with its key. */
export interface LatestMapping extends Sealed {
  readonly version: number;
  readonly principalId: string;
  readonly tokenClass: TokenClass;
  readonly retentionClass: string;
  readonly dekId: string;
  readonly issuedBy: string;
  readonly isSynthetic: boolean;
  /** Null once the key is destroyed: that is the erasure (DM-01 §04). */
  readonly wrapped: Buffer | null;
  readonly arn: string;
}

export async function latest(deps: VaultDeps, token: string): Promise<LatestMapping | null> {
  if (!isDisplayId('tok', token)) return null;
  const { rows } = await deps.pool.query<{
    mapping_version: number;
    principal_id: string;
    token_class: TokenClass;
    retention_class: string;
    dek_id: string;
    ciphertext: Buffer;
    nonce: Buffer;
    auth_tag: Buffer;
    issued_by_service: string;
    is_synthetic: boolean;
    wrapped_dek: Buffer | null;
    kms_key_arn: string;
  }>(
    `SELECT m.mapping_version, m.principal_id, m.token_class, m.retention_class, m.dek_id,
            m.ciphertext, m.nonce, m.auth_tag, m.issued_by_service, m.is_synthetic,
            d.wrapped_dek, c.kms_key_arn
       FROM app.token_mapping m
       JOIN app.principal_dek d ON d.dek_id = m.dek_id
       JOIN app.cmk_register c ON c.cmk_id = d.cmk_id
      WHERE m.token = $1
      ORDER BY m.mapping_version DESC LIMIT 1`,
    [token],
  );
  const [row] = rows;
  return row === undefined
    ? null
    : {
        version: row.mapping_version,
        principalId: row.principal_id,
        tokenClass: row.token_class,
        retentionClass: row.retention_class,
        dekId: row.dek_id,
        ciphertext: row.ciphertext,
        nonce: row.nonce,
        authTag: row.auth_tag,
        issuedBy: row.issued_by_service,
        isSynthetic: row.is_synthetic,
        wrapped: row.wrapped_dek,
        arn: row.kms_key_arn,
      };
}

/** Whether a service may read back values of this class on this clock. */
export async function mayRead(
  deps: VaultDeps,
  service: string,
  found: Pick<LatestMapping, 'tokenClass' | 'retentionClass'>,
): Promise<boolean> {
  const { rowCount } = await deps.pool.query(
    `SELECT 1 FROM app.service_token_grant g
       JOIN app.token_class t USING (token_class)
      WHERE g.service_id = $1 AND g.token_class = $2 AND g.retention_class = $3
        AND g.may_detokenise AND t.is_active`,
    [service, found.tokenClass, found.retentionClass],
  );
  return rowCount === 1;
}

/** A key for a person and clock: the stored one, or a new one not stored yet. */
export async function holdKey(
  deps: VaultDeps,
  subject: Subject,
  retentionClass: string,
): Promise<HeldKey | null> {
  const { rows } = await deps.pool.query<{
    principal_id: string;
    dek_id: string | null;
    wrapped_dek: Buffer | null;
    kms_key_arn: string;
  }>(
    `SELECT p.principal_id, d.dek_id, d.wrapped_dek, c.kms_key_arn
       FROM app.principal p
       LEFT JOIN app.principal_dek d
         ON d.principal_id = p.principal_id AND d.retention_class = $3
       LEFT JOIN app.cmk_register c ON c.cmk_id = d.cmk_id
      WHERE p.subject_type = $1 AND p.subject_ref = $2`,
    [subject.type, subject.ref, retentionClass],
  );
  const [row] = rows;
  if (row === undefined) return null;
  const principalId = row.principal_id;
  const context = { principalId, retentionClass };
  if (row.dek_id !== null) {
    if (row.wrapped_dek === null) throw new VaultError('PRIVACY.ERASED');
    const key = await deps.keys.unwrap(row.kms_key_arn, row.wrapped_dek, context);
    return { principalId, dekId: row.dek_id, key, fresh: null };
  }
  const { rows: cmks } = await deps.pool.query<{ cmk_id: string; kms_key_arn: string }>(
    `SELECT cmk_id, kms_key_arn FROM app.cmk_register
      WHERE retention_class = $1 AND status = 'active' ORDER BY vintage_year DESC LIMIT 1`,
    [retentionClass],
  );
  const [cmk] = cmks;
  if (cmk === undefined) throw new VaultError('PRIVACY.NO_ACTIVE_KEY', retentionClass);
  const made = await deps.keys.generateDataKey(cmk.kms_key_arn, context);
  const dekId = newUuidV7();
  return {
    principalId,
    dekId,
    key: made.plaintext,
    fresh: { dekId, wrapped: made.wrapped, cmkId: cmk.cmk_id },
  };
}

/** The stored key's ID, after storing the fresh one if there was none. */
export async function storedDek(
  tx: Tx,
  principal: Principal,
  retentionClass: string,
  fresh: FreshDek | null,
  now: Date,
): Promise<string | null> {
  if (fresh !== null) {
    await tx.query(
      `INSERT INTO app.principal_dek
         (dek_id, principal_id, retention_class, cmk_id, wrapped_dek, created_at, is_synthetic)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (principal_id, retention_class) DO NOTHING`,
      [
        fresh.dekId,
        principal.principalId,
        retentionClass,
        fresh.cmkId,
        fresh.wrapped,
        now,
        principal.isSynthetic,
      ],
    );
  }
  const { rows } = await tx.query<{ dek_id: string; status: string }>(
    `SELECT dek_id, status FROM app.principal_dek
      WHERE principal_id = $1 AND retention_class = $2 FOR SHARE`,
    [principal.principalId, retentionClass],
  );
  const [row] = rows;
  if (row === undefined) return null;
  if (row.status !== 'active') throw new VaultError('PRIVACY.ERASED');
  return row.dek_id;
}

export function refuseUnlessActive(principal: Pick<Principal, 'status'>): void {
  // While an erasure waits for approval, a new value would escape its scope (DM-01 §03).
  if (principal.status === 'erasure_pending') throw new VaultError('PRIVACY.ERASURE_PENDING');
  if (principal.status === 'erased') throw new VaultError('PRIVACY.ERASED');
}

export function refuseRealDataOnLocalKeys(deps: VaultDeps, authority: Authority): void {
  if (deps.keys.kind === 'local' && !authority.context.isSynthetic) {
    throw new VaultError('PRIVACY.REAL_DATA_ON_LOCAL_KEYS');
  }
}

async function issueRule(deps: VaultDeps, service: string, tokenClass: string): Promise<ClassRule> {
  const { rows } = await deps.pool.query<{
    retention_class: string;
    clock_start: string;
    normaliser_name: string | null;
    max_plaintext_bytes: number;
  }>(
    `SELECT g.retention_class, r.clock_start, t.normaliser_name, t.max_plaintext_bytes
       FROM app.service_token_grant g
       JOIN app.token_class t USING (token_class)
       JOIN app.retention_class r ON r.retention_class = g.retention_class
      WHERE g.service_id = $1 AND g.token_class = $2 AND g.may_issue
        AND t.is_active AND r.is_active`,
    [service, tokenClass],
  );
  const [row] = rows;
  if (row === undefined) throw new VaultError('PRIVACY.NO_GRANT', tokenClass);
  if (rows.length > 1) throw new VaultError('PRIVACY.AMBIGUOUS_GRANT', tokenClass);
  return {
    retentionClass: row.retention_class,
    clockStart: row.clock_start,
    normaliserName: row.normaliser_name,
    maxBytes: row.max_plaintext_bytes,
  };
}

async function prepare(deps: VaultDeps, rule: ClassRule, value: Personal): Promise<Prepared> {
  const given = value.reveal();
  const n = rule.normaliserName === null ? null : normaliser(rule.normaliserName);
  const text = n === null ? given : n.apply(given);
  if (text === null || text === '' || Buffer.byteLength(text, 'utf8') > rule.maxBytes) {
    throw new VaultError('PRIVACY.BAD_VALUE');
  }
  if (n === null) return { text, bidx: null, pepperVersion: null, normaliserVersion: null };
  const { rows } = await deps.pool.query<{ pepper_version: number; kms_key_arn: string }>(
    `SELECT pepper_version, kms_key_arn FROM app.pepper_register WHERE status = 'active'`,
  );
  const [pepper] = rows;
  // Two active peppers would give one value two codes, and a person could not be found.
  if (pepper === undefined || rows.length > 1) {
    throw new VaultError('PRIVACY.NO_ACTIVE_KEY', 'pepper');
  }
  const bidx = await deps.keys.mac(pepper.kms_key_arn, Buffer.from(text, 'utf8'));
  return {
    text,
    bidx,
    pepperVersion: pepper.pepper_version,
    normaliserVersion: n.version,
  };
}

interface Storing {
  readonly service: string;
  readonly request: TokeniseRequest;
  readonly rule: ClassRule;
  readonly prepared: Prepared;
  readonly principal: Principal;
  readonly held: HeldKey;
  readonly now: Date;
}

async function storeToken(tx: Tx, given: Storing): Promise<string> {
  const { service, request, rule, prepared, principal, held, now } = given;
  const token = toDisplayId('tok', newId('tok', now));
  const { principalId } = principal;
  const { tokenClass } = request;
  const { retentionClass } = rule;
  await insertMapping(tx, {
    token,
    version: 1,
    principalId,
    tokenClass,
    retentionClass,
    dekId: held.dekId,
    sealed: seal(held.key, prepared.text, {
      token,
      version: 1,
      principalId,
      tokenClass,
      retentionClass,
    }),
    prepared,
    service,
    reason: null,
    isSynthetic: principal.isSynthetic,
    now,
  });
  // A clock that runs from the record itself starts at the first one (DM-01 §12). The others start
  // at a closure, a withdrawal or an erasure.
  if (rule.clockStart === 'record_date') {
    await tx.query(
      `INSERT INTO app.retention_binding
         (binding_id, principal_id, retention_class, clock_started_at, shred_not_before, origin)
       SELECT $1, $2, r.retention_class, $4::timestamptz,
              (($4::timestamptz AT TIME ZONE 'Asia/Kolkata')::date
                + make_interval(months => r.floor_months))::date, 'first_token'
         FROM app.retention_class r WHERE r.retention_class = $3
       ON CONFLICT (principal_id, retention_class) DO NOTHING`,
      [newUuidV7(), principalId, retentionClass, now],
    );
  }
  return token;
}

/** The person's token that already stands for this value on this clock, if any. */
async function findToken(tx: Tx, given: Storing): Promise<string | null> {
  const { request, rule, prepared, principal, held } = given;
  const { rows } = await tx.query<{
    token: string;
    mapping_version: number;
    ciphertext: Buffer;
    nonce: Buffer;
    auth_tag: Buffer;
  }>(
    `SELECT m.token, m.mapping_version, m.ciphertext, m.nonce, m.auth_tag
       FROM app.token_mapping m
      WHERE m.principal_id = $1 AND m.token_class = $2 AND m.dek_id = $3
        AND ($4::bytea IS NULL OR m.bidx = $4::bytea)
        AND NOT EXISTS (SELECT 1 FROM app.token_mapping later
                         WHERE later.token = m.token
                           AND later.mapping_version > m.mapping_version)
      ORDER BY m.created_at, m.token`,
    [principal.principalId, request.tokenClass, held.dekId, prepared.bidx],
  );
  // A class that cannot be searched has no code to compare, so its few values are compared here, in
  // this process: nothing is read out.
  const same = rows.find(
    (row) =>
      prepared.bidx !== null ||
      sameText(
        open(
          held.key,
          { ciphertext: row.ciphertext, nonce: row.nonce, authTag: row.auth_tag },
          {
            token: row.token,
            version: row.mapping_version,
            principalId: principal.principalId,
            tokenClass: request.tokenClass,
            retentionClass: rule.retentionClass,
          },
        ),
        prepared.text,
      ),
  );
  return same?.token ?? null;
}

async function insertMapping(
  tx: Tx,
  row: {
    readonly token: string;
    readonly version: number;
    readonly principalId: string;
    readonly tokenClass: string;
    readonly retentionClass: string;
    readonly dekId: string;
    readonly sealed: Sealed;
    readonly prepared: Prepared;
    readonly service: string;
    readonly reason: string | null;
    readonly isSynthetic: boolean;
    readonly now: Date;
  },
): Promise<void> {
  await tx.query(
    `INSERT INTO app.token_mapping
       (token, mapping_version, principal_id, token_class, retention_class, dek_id, ciphertext,
        nonce, auth_tag, bidx, bidx_pepper_version, normaliser_version, issued_by_service,
        supersedes_reason_code, is_synthetic, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)`,
    [
      row.token,
      row.version,
      row.principalId,
      row.tokenClass,
      row.retentionClass,
      row.dekId,
      row.sealed.ciphertext,
      row.sealed.nonce,
      row.sealed.authTag,
      row.prepared.bidx,
      row.prepared.pepperVersion,
      row.prepared.normaliserVersion,
      row.service,
      row.reason,
      row.isSynthetic,
      row.now,
    ],
  );
}
