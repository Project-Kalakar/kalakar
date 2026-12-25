import { firstBreak, requireIntact } from './integrity.js';
import { writeAudit } from '@kalakar/audit';
import {
  GI_CLAIM_BASES,
  GI_REFUSAL_REASONS,
  GI_WITHDRAWAL_REASONS,
  SYNTHETIC_GI_CODES,
  type GiClaimView,
  type GiCodes,
  type GiDecision,
  type GiRegistrationStatus,
  type GiRegistrationView,
  type NewGiRegistration,
  type ProvenanceContract,
  type ProvenanceLinkView,
} from '@kalakar/contracts';
import { constraintOf, transaction, type Tx } from '@kalakar/db';
import { fromDisplayId, isDisplayId, isUuidV7, toDisplayId, type Id } from '@kalakar/ids';
import { authorise, type Authority, type Caller } from '@kalakar/permissions';
import { readReference } from '../domain/reference.js';
import { ProvenanceError } from '../domain/errors.js';
import {
  appendInTransaction,
  appendLink,
  chainOf,
  type ChainHeader,
  type Reader,
} from './append.js';
import { FORM, SERVICE, type ProvenanceDeps } from './deps.js';

const CODE = /^[A-Z]+\.[A-Z_]+$/;
const DAY = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;
const IST_OFFSET_MS = (5 * 60 + 30) * 60 * 1000;

/** Today, as a calendar day in India (DM-00 §07): a registration is valid through its last day. */
function indiaToday(now: Date): string {
  return new Date(now.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
}

/** The codes this authority may use: the written ones, and the labelled synthetic ones in tests. */
function codesFor(authority: Authority): GiCodes {
  const synthetic = authority.context.isSynthetic;
  return {
    bases: [...GI_CLAIM_BASES, ...(synthetic ? SYNTHETIC_GI_CODES.bases : [])],
    refusals: [...GI_REFUSAL_REASONS, ...(synthetic ? SYNTHETIC_GI_CODES.refusals : [])],
    withdrawals: [...GI_WITHDRAWAL_REASONS, ...(synthetic ? SYNTHETIC_GI_CODES.withdrawals : [])],
    synthetic,
  };
}

interface LinkRow {
  previous_prefix: string | null;
  entry_prefix: string;
  chain_seq: number;
  event_type: string;
  occurred_at: Date;
  recorded_at: Date;
  reason_code: string | null;
  actor: string;
  on_behalf_of: string | null;
  observation_confidence: 'reported' | 'confirmed';
  asset_ref: string | null;
}

interface RegistrationRow {
  gi_registration_id: string;
  registration_number: string;
  application_number: string;
  gi_name: string;
  gi_class: number;
  goods_description: string;
  protected_scope: string;
  registered_proprietor: string;
  territory: string;
  journal_number: string;
  craft_id: string;
  status: GiRegistrationStatus;
  registered_on: string;
  valid_until: string;
}

interface ClaimRow {
  gi_claim_id: string;
  piece_id: string;
  gi_registration_id: string;
  gi_name: string;
  claim_seq: number;
  decision: GiDecision;
  basis: string;
  claimed_by: string;
  verified_by: string | null;
  reason_code: string | null;
  supersedes_claim_id: string | null;
  decided_at: Date | null;
  occurred_at: Date;
}

// Calendar days come back as text, never as a midnight instant that a time zone could move.
const registrationColumns = `gi_registration_id, registration_number, application_number, gi_name,
  gi_class, goods_description, protected_scope, registered_proprietor, territory, journal_number,
  craft_id, status, registered_on::text AS registered_on, valid_until::text AS valid_until`;
const claimColumns = `k.gi_claim_id, k.piece_id, k.gi_registration_id, g.gi_name, k.claim_seq,
  k.decision, k.basis, k.claimed_by, k.verified_by, k.reason_code, k.supersedes_claim_id,
  k.decided_at, k.occurred_at`;
const fromClaim = `FROM app.piece_gi_claim k
  JOIN app.gi_registration g ON g.gi_registration_id = k.gi_registration_id`;

function registrationOut(row: RegistrationRow): GiRegistrationView {
  return {
    registration: row.gi_registration_id,
    registrationNumber: row.registration_number,
    applicationNumber: row.application_number,
    giName: row.gi_name,
    giClass: row.gi_class,
    goodsDescription: row.goods_description,
    protectedScope: row.protected_scope,
    registeredProprietor: row.registered_proprietor,
    territory: row.territory,
    journalNumber: row.journal_number,
    craft: toDisplayId('craft', row.craft_id as Id<'craft'>),
    status: row.status,
    registeredOn: row.registered_on,
    validUntil: row.valid_until,
  };
}

function claimOut(row: ClaimRow): GiClaimView {
  return {
    claim: row.gi_claim_id,
    piece: toDisplayId('piece', row.piece_id as Id<'piece'>),
    registration: row.gi_registration_id,
    giName: row.gi_name,
    seq: row.claim_seq,
    decision: row.decision,
    basis: row.basis,
    claimedBy: row.claimed_by,
    verifiedBy: row.verified_by,
    reasonCode: row.reason_code,
    supersedes: row.supersedes_claim_id,
    decidedAt: row.decided_at,
    occurredAt: row.occurred_at,
  };
}

function linkOut(row: LinkRow): ProvenanceLinkView {
  return {
    seq: row.chain_seq,
    previousPrefix: row.previous_prefix,
    entryPrefix: row.entry_prefix,
    type: row.event_type,
    occurredAt: row.occurred_at,
    recordedAt: row.recorded_at,
    reasonCode: row.reason_code,
    actor: row.actor,
    onBehalfOf: row.on_behalf_of,
    confidence: row.observation_confidence,
    asset: row.asset_ref === null ? null : toDisplayId('asset', row.asset_ref as Id<'asset'>),
  };
}

/**
 * What staff read and do in Provenance (tasks 1.41, 1.42; DM-07 §§04–07): a piece's chain, the GI
 * registrations the Registry granted, and claims that a piece falls inside one, each verified by a
 * second person. Every write is a new row; nothing here edits what was recorded.
 */
export function provenanceDesk(deps: ProvenanceDeps): ProvenanceContract {
  const { pool } = deps;
  const now = deps.now ?? (() => new Date());

  /** The chain a staff member may see, scoped by the maker's cluster and craft. */
  const chainFor = async (
    caller: Caller,
    piece: string,
    permission: 'provenance.view' | 'provenance.gi.claim',
  ): Promise<{ header: ChainHeader; authority: Authority }> => {
    if (!isDisplayId('piece', piece)) throw new ProvenanceError('PROVENANCE.UNKNOWN_PIECE');
    const header = await chainOf(pool, fromDisplayId('piece', piece));
    if (header === undefined) {
      // Asked before anything is said about the piece; the chain begins once PieceCreated arrives.
      await authorise(deps.access(), { caller, permission });
      throw new ProvenanceError('PROVENANCE.NOT_YET');
    }
    const authority = await authorise(deps.access(), {
      caller,
      permission,
      scope: { cluster: header.clusterId, craft: header.craftId },
    });
    if (header.isSynthetic !== authority.context.isSynthetic) {
      throw new ProvenanceError('PROVENANCE.UNKNOWN_PIECE');
    }
    return { header, authority };
  };

  const registration = async (tx: Reader, id: string) => {
    const { rows } = await tx.query<RegistrationRow>(
      `SELECT ${registrationColumns} FROM app.gi_registration WHERE gi_registration_id = $1`,
      [id],
    );
    return rows[0];
  };

  // Coordinate a new claim or verification with a registration change.
  // The validity interval includes both India calendar dates. A refusal
  // must still be possible after the registration lapses.
  async function currentRegistration(tx: Tx, id: string, at: Date) {
    const { rows } = await tx.query<RegistrationRow>(
      `SELECT ${registrationColumns} FROM app.gi_registration WHERE gi_registration_id=$1 FOR SHARE`,
      [id],
    );
    const row = rows[0];
    if (!row) throw new ProvenanceError('PROVENANCE.UNKNOWN_REGISTRATION');
    const day = indiaToday(at);
    if (row.status !== 'registered' || row.registered_on > day || row.valid_until < day)
      throw new ProvenanceError('PROVENANCE.GI_NOT_IN_FORCE');
    return row;
  }

  const claimRow = async (tx: Reader, id: string) => {
    const { rows } = await tx.query<ClaimRow>(
      `SELECT ${claimColumns} ${fromClaim} WHERE k.gi_claim_id = $1`,
      [id],
    );
    return rows[0];
  };

  /** The newest decision for one piece and registration: it says where the claim stands. */
  const latest = async (tx: Tx, pieceId: string, registrationId: string) => {
    const { rows } = await tx.query<ClaimRow>(
      `SELECT ${claimColumns} ${fromClaim}
        WHERE k.piece_id = $1 AND k.gi_registration_id = $2
        ORDER BY k.claim_seq DESC LIMIT 1`,
      [pieceId, registrationId],
    );
    return rows[0];
  };

  const nextSeq = async (tx: Tx, pieceId: string): Promise<number> => {
    const { rows } = await tx.query<{ next: number }>(
      `SELECT COALESCE(max(claim_seq), 0) + 1 AS next FROM app.piece_gi_claim WHERE piece_id = $1`,
      [pieceId],
    );
    return rows[0]?.next ?? 1;
  };

  /** One decision row, idempotent by the ID the caller made: the same request twice is one row. */
  const insertDecision = async (
    tx: Tx,
    row: Omit<ClaimRow, 'gi_name' | 'claim_seq' | 'occurred_at' | 'decided_at'> & {
      readonly at: Date;
    },
  ): Promise<number> => {
    const seq = await nextSeq(tx, row.piece_id);
    await tx.query(
      `INSERT INTO app.piece_gi_claim
         (gi_claim_id, piece_id, claim_seq, gi_registration_id, decision, basis, claimed_by,
          verified_by, reason_code, supersedes_claim_id, decided_at, occurred_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
      [
        row.gi_claim_id,
        row.piece_id,
        seq,
        row.gi_registration_id,
        row.decision,
        row.basis,
        row.claimed_by,
        row.verified_by,
        row.reason_code,
        row.supersedes_claim_id,
        row.verified_by === null ? null : row.at,
        row.at,
      ],
    );
    return seq;
  };

  /** Runs a claim write; a race for the same position is run again, a number taken is refused. */
  const claimWrite = async <T>(work: (tx: Tx) => Promise<T>): Promise<T> => {
    try {
      return await appendInTransaction(pool, work);
    } catch (error) {
      if (constraintOf(error) === 'piece_gi_claim_one_verification') {
        throw new ProvenanceError('PROVENANCE.GI_VERIFIED_ONCE');
      }
      throw error;
    }
  };

  const auditClaim = async (
    tx: Tx,
    authority: Authority,
    id: string,
    action: string,
    after: Record<string, string | null>,
  ) =>
    writeAudit(tx, FORM, {
      ...authority,
      serviceId: SERVICE,
      entityType: 'piece_gi_claim',
      entityId: id,
      action,
      change: { kind: 'create', after },
    });

  async function claimsFor(caller: Caller, waitingOnly: boolean) {
    const authority = await authorise(deps.access(), { caller, permission: 'provenance.view' });
    // A claim waits while it is the newest row for its piece and registration.
    const { rows } = await pool.query<ClaimRow>(
      `SELECT ${claimColumns} ${fromClaim}
           JOIN app.provenance_chain c ON c.piece_id = k.piece_id
          WHERE c.is_synthetic = $1 AND (NOT $2::boolean OR k.decision = 'claimed')
            AND NOT EXISTS (SELECT 1 FROM app.piece_gi_claim later
                             WHERE later.piece_id = k.piece_id
                               AND later.gi_registration_id = k.gi_registration_id
                               AND later.claim_seq > k.claim_seq)
          ORDER BY (k.decision = 'claimed') DESC, k.occurred_at, k.gi_claim_id`,
      [authority.context.isSynthetic, waitingOnly],
    );
    return rows.map(claimOut);
  }

  return {
    async viewProvenance(caller, pieceOrReference) {
      let piece = pieceOrReference;
      if (!isDisplayId('piece', piece)) {
        const reference = readReference(pieceOrReference);
        const found =
          reference === null
            ? undefined
            : (
                await pool.query<{ piece_id: string }>(
                  'SELECT piece_id FROM app.provenance_chain WHERE verification_ref = $1',
                  [reference],
                )
              ).rows[0];
        if (!found) {
          await authorise(deps.access(), { caller, permission: 'provenance.view' });
          throw new ProvenanceError('PROVENANCE.UNKNOWN_PIECE');
        }
        piece = toDisplayId('piece', found.piece_id as Id<'piece'>);
      }
      const { header } = await chainFor(caller, piece, 'provenance.view');
      // One read snapshot keeps the reported position, links and GI decisions consistent.
      return transaction(pool, { isolation: 'REPEATABLE READ' }, async (tx) => {
        const links = await tx.query<LinkRow>(
          `SELECT chain_seq, event_type, occurred_at, recorded_at, reason_code, actor, on_behalf_of,
                  observation_confidence, asset_ref,
                  left(encode(prev_row_hash, 'hex'),10) AS previous_prefix,
                  left(encode(row_hash, 'hex'),10) AS entry_prefix
             FROM app.provenance_event WHERE piece_id = $1 ORDER BY chain_seq`,
          [header.pieceId],
        );
        const brokenAt = await firstBreak(tx, header.pieceId);
        const claims = await tx.query<ClaimRow>(
          `SELECT ${claimColumns} ${fromClaim} WHERE k.piece_id = $1 ORDER BY k.claim_seq`,
          [header.pieceId],
        );
        return {
          piece,
          artisan: toDisplayId('artisan', header.artisanId as Id<'artisan'>),
          craft: toDisplayId('craft', header.craftId as Id<'craft'>),
          chain: header.display,
          verificationRef: header.verificationRef,
          mintedAt: header.mintedAt,
          links: links.rows.map(linkOut),
          brokenAt,
          giClaims: claims.rows.map(claimOut),
        };
      });
    },

    async listGiRegistrations(caller) {
      await authorise(deps.access(), { caller, permission: 'provenance.view' });
      const { rows } = await pool.query<RegistrationRow>(
        `SELECT ${registrationColumns} FROM app.gi_registration ORDER BY gi_name, registration_number`,
      );
      return rows.map(registrationOut);
    },

    async recordGiRegistration(caller, input) {
      checkRegistration(input);
      const authority = await authorise(deps.access(), {
        caller,
        permission: 'provenance.gi.registry.edit',
      });
      const craftId = fromDisplayId('craft', input.craft);
      const same = (row: RegistrationRow) =>
        row.registration_number === input.registrationNumber &&
        row.application_number === input.applicationNumber &&
        row.gi_name === input.giName &&
        row.gi_class === input.giClass &&
        row.goods_description === input.goodsDescription &&
        row.protected_scope === input.protectedScope &&
        row.registered_proprietor === input.registeredProprietor &&
        row.territory === input.territory &&
        row.journal_number === input.journalNumber &&
        row.craft_id === craftId &&
        row.registered_on === input.registeredOn &&
        row.valid_until === input.validUntil;
      try {
        await transaction(pool, { isolation: 'READ COMMITTED' }, async (tx) => {
          const { rowCount } = await tx.query(
            `INSERT INTO app.gi_registration
               (gi_registration_id, registration_number, application_number, gi_name, gi_class,
                goods_description, protected_scope, registered_proprietor, territory,
                journal_number, craft_id, status, registered_on, valid_until)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 'registered', $12, $13)
             ON CONFLICT (gi_registration_id) DO NOTHING`,
            [
              input.registration,
              input.registrationNumber,
              input.applicationNumber,
              input.giName,
              input.giClass,
              input.goodsDescription,
              input.protectedScope,
              input.registeredProprietor,
              input.territory,
              input.journalNumber,
              craftId,
              input.registeredOn,
              input.validUntil,
            ],
          );
          if (rowCount !== 1) return;
          await writeAudit(tx, FORM, {
            ...authority,
            serviceId: SERVICE,
            entityType: 'gi_registration',
            entityId: input.registration,
            action: 'recorded',
            change: {
              kind: 'create',
              after: {
                status: 'registered',
                craft_id: input.craft,
                valid_until_date: input.validUntil,
              },
            },
          });
        });
      } catch (error) {
        if (constraintOf(error) === 'gi_registration_number_uq') {
          throw new ProvenanceError('PROVENANCE.GI_NUMBER_TAKEN');
        }
        throw error;
      }
      const saved = await registration(pool, input.registration);
      if (saved === undefined) throw new ProvenanceError('PROVENANCE.NOT_SAVED');
      if (!same(saved)) throw new ProvenanceError('PROVENANCE.CONFLICT');
      return registrationOut(saved);
    },

    async changeGiRegistration(caller, input) {
      if (
        !isUuidV7(input.registration) ||
        !['registered', 'lapsed', 'removed'].includes(input.status) ||
        !DAY.test(input.validUntil) ||
        input.journalNumber.trim() === ''
      ) {
        throw new ProvenanceError('PROVENANCE.BAD_REGISTRATION');
      }
      const authority = await authorise(deps.access(), {
        caller,
        permission: 'provenance.gi.registry.edit',
      });
      await transaction(pool, { isolation: 'READ COMMITTED' }, async (tx) => {
        const { rows } = await tx.query<RegistrationRow>(
          `SELECT ${registrationColumns} FROM app.gi_registration
            WHERE gi_registration_id = $1 FOR UPDATE`,
          [input.registration],
        );
        const [prior] = rows;
        if (prior === undefined) throw new ProvenanceError('PROVENANCE.UNKNOWN_REGISTRATION');
        // DM-07 §07: removed is terminal; lapsed returns to registered on renewal.
        if (prior.status === 'removed') throw new ProvenanceError('PROVENANCE.GI_REMOVED');
        if (input.validUntil <= prior.registered_on) {
          throw new ProvenanceError('PROVENANCE.BAD_REGISTRATION');
        }
        if (
          prior.status === input.status &&
          prior.valid_until === input.validUntil &&
          prior.journal_number === input.journalNumber
        ) {
          return;
        }
        await tx.query(
          `UPDATE app.gi_registration SET status = $2, journal_number = $3, valid_until = $4
            WHERE gi_registration_id = $1`,
          [input.registration, input.status, input.journalNumber, input.validUntil],
        );
        await writeAudit(tx, FORM, {
          ...authority,
          serviceId: SERVICE,
          entityType: 'gi_registration',
          entityId: input.registration,
          action: 'changed',
          change: {
            kind: 'update',
            before: {
              status: prior.status,
              valid_until_date: prior.valid_until,
              journal_changed: 'false',
            },
            after: {
              status: input.status,
              valid_until_date: input.validUntil,
              journal_changed: String(prior.journal_number !== input.journalNumber),
            },
          },
        });
      });
      const saved = await registration(pool, input.registration);
      if (saved === undefined) throw new ProvenanceError('PROVENANCE.NOT_SAVED');
      return registrationOut(saved);
    },

    async giCodes(caller) {
      return codesFor(await authorise(deps.access(), { caller, permission: 'provenance.view' }));
    },

    async claimGi(caller, input) {
      if (!isUuidV7(input.claim) || !isUuidV7(input.registration) || !CODE.test(input.basis)) {
        throw new ProvenanceError('PROVENANCE.BAD_CLAIM');
      }
      const { header, authority } = await chainFor(caller, input.piece, 'provenance.gi.claim');
      if (!codesFor(authority).bases.includes(input.basis)) {
        throw new ProvenanceError('PROVENANCE.GI_CODE_UNKNOWN');
      }
      const same = (row: ClaimRow) =>
        row.piece_id === header.pieceId &&
        row.gi_registration_id === input.registration &&
        row.decision === 'claimed' &&
        row.basis === input.basis &&
        row.claimed_by === caller.actor;
      const earlier = await claimRow(pool, input.claim);
      if (earlier !== undefined) {
        if (!same(earlier)) throw new ProvenanceError('PROVENANCE.CONFLICT');
        return claimOut(earlier);
      }
      const at = now();
      await claimWrite(async (tx) => {
        await requireIntact(tx, header.pieceId);
        const granted = await currentRegistration(tx, input.registration, at);
        if (granted.craft_id !== header.craftId) {
          throw new ProvenanceError('PROVENANCE.GI_OTHER_CRAFT');
        }
        const standing = await latest(tx, header.pieceId, input.registration);
        if (standing?.decision === 'claimed') throw new ProvenanceError('PROVENANCE.GI_CLAIMED');
        if (standing?.decision === 'verified') throw new ProvenanceError('PROVENANCE.GI_VERIFIED');
        // One verified claim per piece and registration, ever (DM-07 §07's unique index).
        if (standing?.decision === 'withdrawn') {
          throw new ProvenanceError('PROVENANCE.GI_VERIFIED_ONCE');
        }
        const seq = await insertDecision(tx, {
          gi_claim_id: input.claim,
          piece_id: header.pieceId,
          gi_registration_id: input.registration,
          decision: 'claimed',
          basis: input.basis,
          claimed_by: caller.actor,
          verified_by: null,
          reason_code: null,
          supersedes_claim_id: null,
          at,
        });
        await auditClaim(tx, authority, input.claim, 'claimed', {
          decision: 'claimed',
          basis: input.basis,
          gi_registration_id: input.registration,
          claim_seq: seq.toString(),
        });
      });
      const saved = await claimRow(pool, input.claim);
      if (saved === undefined) throw new ProvenanceError('PROVENANCE.NOT_SAVED');
      if (!same(saved)) throw new ProvenanceError('PROVENANCE.CONFLICT');
      return claimOut(saved);
    },

    async decideGiClaim(caller, input) {
      if (
        !isUuidV7(input.decisionId) ||
        !isUuidV7(input.claim) ||
        !['verified', 'refused'].includes(input.decision) ||
        (input.decision === 'verified') !== (input.reasonCode === null)
      ) {
        throw new ProvenanceError('PROVENANCE.BAD_DECISION');
      }
      const claim = await claimRow(pool, input.claim);
      if (claim === undefined) throw new ProvenanceError('PROVENANCE.UNKNOWN_CLAIM');
      const header = await chainOf(pool, claim.piece_id);
      if (header === undefined) throw new ProvenanceError('PROVENANCE.UNKNOWN_CLAIM');
      // Dual control on the row (DM-07 §07): the verifier steps up, and the row refuses the
      // claimant as their own second pair of eyes.
      const authority = await authorise(deps.access(), {
        caller,
        permission: 'provenance.gi.verify',
        scope: { cluster: header.clusterId, craft: header.craftId },
        dualControl: 'own_row',
      });
      if (header.isSynthetic !== authority.context.isSynthetic) {
        throw new ProvenanceError('PROVENANCE.UNKNOWN_CLAIM');
      }
      if (caller.actor === claim.claimed_by) throw new ProvenanceError('PROVENANCE.SAME_PERSON');
      if (input.reasonCode !== null && !codesFor(authority).refusals.includes(input.reasonCode)) {
        throw new ProvenanceError('PROVENANCE.GI_CODE_UNKNOWN');
      }
      const same = (row: ClaimRow) =>
        row.piece_id === claim.piece_id &&
        row.gi_registration_id === claim.gi_registration_id &&
        row.decision === input.decision &&
        row.verified_by === caller.actor &&
        row.reason_code === input.reasonCode;
      const earlier = await claimRow(pool, input.decisionId);
      if (earlier !== undefined) {
        if (!same(earlier)) throw new ProvenanceError('PROVENANCE.CONFLICT');
        return claimOut(earlier);
      }
      const at = now();
      await claimWrite(async (tx) => {
        const standing = await latest(tx, claim.piece_id, claim.gi_registration_id);
        if (standing?.gi_claim_id !== claim.gi_claim_id || claim.decision !== 'claimed') {
          throw new ProvenanceError('PROVENANCE.GI_DECIDED');
        }
        if (input.decision === 'verified') {
          await requireIntact(tx, claim.piece_id);
          await currentRegistration(tx, claim.gi_registration_id, at);
        }
        const seq = await insertDecision(tx, {
          gi_claim_id: input.decisionId,
          piece_id: claim.piece_id,
          gi_registration_id: claim.gi_registration_id,
          decision: input.decision,
          basis: claim.basis,
          claimed_by: claim.claimed_by,
          verified_by: caller.actor,
          reason_code: input.reasonCode,
          supersedes_claim_id: null,
          at,
        });
        // A verified claim reaches the page and the chain in the same transaction (§07).
        if (input.decision === 'verified') {
          await appendLink(
            tx,
            header,
            {
              eventType: 'GiClaimRecorded',
              reasonCode: null,
              actor: caller.actor,
              onBehalfOf: null,
              assetRef: null,
              occurredAt: at,
              device: null,
              sourceEventId: null,
              supersedesEventId: null,
              payload: { gi_registration_id: claim.gi_registration_id },
            },
            authority.context,
          );
        }
        await auditClaim(tx, authority, input.decisionId, input.decision, {
          decision: input.decision,
          reason_code: input.reasonCode,
          gi_registration_id: claim.gi_registration_id,
          claim_seq: seq.toString(),
        });
      });
      const saved = await claimRow(pool, input.decisionId);
      if (saved === undefined) throw new ProvenanceError('PROVENANCE.NOT_SAVED');
      if (!same(saved)) throw new ProvenanceError('PROVENANCE.CONFLICT');
      return claimOut(saved);
    },

    async withdrawGiClaim(caller, input) {
      if (!isUuidV7(input.withdrawalId) || !isUuidV7(input.claim) || !CODE.test(input.reasonCode)) {
        throw new ProvenanceError('PROVENANCE.BAD_DECISION');
      }
      const verified = await claimRow(pool, input.claim);
      if (verified === undefined) throw new ProvenanceError('PROVENANCE.UNKNOWN_CLAIM');
      const { header, authority } = await chainFor(
        caller,
        toDisplayId('piece', verified.piece_id as Id<'piece'>),
        'provenance.gi.claim',
      );
      if (!codesFor(authority).withdrawals.includes(input.reasonCode)) {
        throw new ProvenanceError('PROVENANCE.GI_CODE_UNKNOWN');
      }
      const same = (row: ClaimRow) =>
        row.decision === 'withdrawn' &&
        row.supersedes_claim_id === verified.gi_claim_id &&
        row.claimed_by === caller.actor &&
        row.reason_code === input.reasonCode;
      const earlier = await claimRow(pool, input.withdrawalId);
      if (earlier !== undefined) {
        if (!same(earlier)) throw new ProvenanceError('PROVENANCE.CONFLICT');
        return claimOut(earlier);
      }
      await claimWrite(async (tx) => {
        const standing = await latest(tx, header.pieceId, verified.gi_registration_id);
        if (standing?.gi_claim_id !== verified.gi_claim_id || verified.decision !== 'verified') {
          throw new ProvenanceError('PROVENANCE.GI_NOT_VERIFIED');
        }
        const seq = await insertDecision(tx, {
          gi_claim_id: input.withdrawalId,
          piece_id: header.pieceId,
          gi_registration_id: verified.gi_registration_id,
          decision: 'withdrawn',
          basis: verified.basis,
          claimed_by: caller.actor,
          verified_by: null,
          reason_code: input.reasonCode,
          supersedes_claim_id: verified.gi_claim_id,
          at: now(),
        });
        await auditClaim(tx, authority, input.withdrawalId, 'withdrawn', {
          decision: 'withdrawn',
          reason_code: input.reasonCode,
          gi_registration_id: verified.gi_registration_id,
          claim_seq: seq.toString(),
        });
      });
      const saved = await claimRow(pool, input.withdrawalId);
      if (saved === undefined) throw new ProvenanceError('PROVENANCE.NOT_SAVED');
      if (!same(saved)) throw new ProvenanceError('PROVENANCE.CONFLICT');
      return claimOut(saved);
    },

    listGiClaims: (caller) => claimsFor(caller, false),
    listGiClaimsAwaiting: (caller) => claimsFor(caller, true),
  };
}

function checkRegistration(input: NewGiRegistration): void {
  const texts = [
    input.registrationNumber,
    input.applicationNumber,
    input.giName,
    input.goodsDescription,
    input.protectedScope,
    input.registeredProprietor,
    input.territory,
    input.journalNumber,
  ];
  if (
    !isUuidV7(input.registration) ||
    !isDisplayId('craft', input.craft) ||
    texts.some((text) => text.trim() === '' || text !== text.trim()) ||
    !Number.isInteger(input.giClass) ||
    input.giClass < 1 ||
    input.giClass > 45 ||
    !DAY.test(input.registeredOn) ||
    !DAY.test(input.validUntil) ||
    input.validUntil <= input.registeredOn
  ) {
    throw new ProvenanceError('PROVENANCE.BAD_REGISTRATION');
  }
}
