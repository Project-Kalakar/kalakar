import { setTimeout as delay } from 'node:timers/promises';
import { constraintOf, transaction, type Pool, type Tx } from '@kalakar/db';
import {
  ProvenanceRecorded,
  rfc3339,
  type EventContext,
  type ProvenanceEventType,
} from '@kalakar/events';
import { newUuidV7, toDisplayId, type Id } from '@kalakar/ids';
import { writeOutbox } from '@kalakar/outbox';
import { rowHash } from '../domain/chain.js';
import { ProvenanceError } from '../domain/errors.js';
import { FORM } from './deps.js';

/** The header every link of one object's chain shares (DM-07 §04). */
export interface ChainHeader {
  readonly chainId: string;
  readonly display: string;
  readonly pieceId: string;
  readonly verificationRef: string;
  readonly artisanId: string;
  readonly craftId: string;
  readonly clusterId: string;
  readonly isSynthetic: boolean;
  readonly mintedAt: Date;
}

/** One fact to append. Everything evidentiary is a typed field; `payload` is never evidence (§06). */
export interface Link {
  readonly eventType: ProvenanceEventType;
  readonly reasonCode: string | null;
  /** `user_…` or `system:…`: who performed the action. */
  readonly actor: string;
  /** `artisan_…` when someone acted for the maker, else null. */
  readonly onBehalfOf: string | null;
  readonly assetRef: string | null;
  readonly occurredAt: Date;
  /** A device's own time and how far out its clock was: field-observed types only (DM-00 §07). */
  readonly device: { readonly occurredAt: Date; readonly clockOffsetMs: number } | null;
  /** The upstream event that caused it: a second delivery is refused by a unique index (§05). */
  readonly sourceEventId: string | null;
  readonly supersedesEventId: string | null;
  readonly payload: Readonly<Record<string, unknown>>;
}

interface HeaderRow {
  chain_id: string;
  display_id: string;
  piece_id: string;
  verification_ref: string;
  artisan_id: string;
  craft_id: string;
  cluster_id: string;
  is_synthetic: boolean;
  minted_at: Date;
}

export const headerColumns = `chain_id, display_id, piece_id, verification_ref, artisan_id,
  craft_id, cluster_id, is_synthetic, minted_at`;

export function toHeader(row: HeaderRow): ChainHeader {
  return {
    chainId: row.chain_id,
    display: row.display_id,
    pieceId: row.piece_id,
    verificationRef: row.verification_ref,
    artisanId: row.artisan_id,
    craftId: row.craft_id,
    clusterId: row.cluster_id,
    isSynthetic: row.is_synthetic,
    mintedAt: row.minted_at,
  };
}

/** Either a transaction or the pool: whatever can run one read. */
export type Reader = Pick<Tx, 'query'>;

export async function chainOf(tx: Reader, pieceId: string): Promise<ChainHeader | undefined> {
  const { rows } = await tx.query<HeaderRow>(
    `SELECT ${headerColumns} FROM app.provenance_chain WHERE piece_id = $1`,
    [pieceId],
  );
  const [row] = rows;
  return row === undefined ? undefined : toHeader(row);
}

/**
 * Appends one link to an object's chain and publishes it (DM-07 §06, §10). It reads the tip through
 * the chain's own index, hashes over it, and inserts; the database's guard checks contiguity, the
 * predecessor and the hash again. Run it inside `appendInTransaction`: two appends that read the same
 * tip cannot both commit, and the loser runs again from the new tip.
 */
export async function appendLink(
  tx: Tx,
  header: ChainHeader,
  link: Link,
  context: EventContext,
): Promise<{ readonly seq: number; readonly eventId: string }> {
  const { rows: types } = await tx.query<{ is_genesis: boolean; is_field_observed: boolean }>(
    `SELECT is_genesis, is_field_observed FROM app.provenance_event_type WHERE event_type = $1`,
    [link.eventType],
  );
  const [type] = types;
  if (type === undefined) throw new ProvenanceError('PROVENANCE.UNKNOWN_TYPE');
  if (type.is_field_observed !== (link.device !== null)) {
    throw new ProvenanceError('PROVENANCE.DEVICE_TIME');
  }
  const { rows: tips } = await tx.query<{ chain_seq: number; row_hash: Buffer }>(
    `SELECT chain_seq, row_hash FROM app.provenance_event
      WHERE piece_id = $1 ORDER BY chain_seq DESC LIMIT 1`,
    [header.pieceId],
  );
  const [tip] = tips;
  const seq = (tip?.chain_seq ?? 0) + 1;
  const previous = tip?.row_hash ?? null;
  const confidence = type.is_field_observed ? 'reported' : 'confirmed';
  const hash = rowHash(previous, {
    pieceId: header.pieceId,
    chainSeq: seq,
    eventType: link.eventType,
    reasonCode: link.reasonCode,
    actor: link.actor,
    onBehalfOf: link.onBehalfOf,
    artisanId: header.artisanId,
    craftId: header.craftId,
    artisanNameToken: null,
    assetRef: link.assetRef,
    observationConfidence: confidence,
    occurredAt: link.occurredAt,
  });
  const eventId = newUuidV7();
  // The four pinned flags are read from the catalogue in the same statement, so a row cannot
  // disagree with the vocabulary it names (§03).
  await tx.query(
    `INSERT INTO app.provenance_event
       (provenance_event_id, piece_id, chain_seq, event_type, reason_code, actor, on_behalf_of,
        payload, prev_row_hash, row_hash, observation_confidence, occurred_at, client_occurred_at,
        clock_offset_ms, artisan_id, craft_id, asset_ref, source_event_id, supersedes_event_id,
        type_is_genesis, type_is_field_observed, type_requires_reason, type_requires_asset)
     SELECT $1, $2, $3, t.event_type, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16,
            $17, $18, t.is_genesis, t.is_field_observed, t.requires_reason, t.requires_asset
       FROM app.provenance_event_type t WHERE t.event_type = $19`,
    [
      eventId,
      header.pieceId,
      seq,
      link.reasonCode,
      link.actor,
      link.onBehalfOf,
      JSON.stringify(link.payload),
      previous,
      hash,
      confidence,
      link.occurredAt,
      link.device?.occurredAt ?? null,
      link.device?.clockOffsetMs ?? null,
      header.artisanId,
      header.craftId,
      link.assetRef,
      link.sourceEventId,
      link.supersedesEventId,
      link.eventType,
    ],
  );
  await writeOutbox(
    tx,
    FORM,
    ProvenanceRecorded.topic,
    ProvenanceRecorded.create({
      aggregateId: header.display,
      context,
      payload: {
        piece_ref: toDisplayId('piece', header.pieceId as Id<'piece'>),
        provenance_event_type: link.eventType,
        chain_seq: seq,
        occurred_at: rfc3339(link.occurredAt),
        reason_code: link.reasonCode,
      },
    }),
  );
  return { seq, eventId };
}

const ATTEMPTS = 5;
// Two appends to one object that read the same tip: the loser's insert meets the chain's unique
// index in whichever partition the row landed (`provenance_event_p07_chain`), or a serialization
// failure, which `transaction` retries itself. A minted reference that collides is drawn again.
const RECOMPUTE = /^(provenance_event_p[0-9]{2}_chain|provenance_chain_verification_uq)$/;

/**
 * DM-00 §22's append: on losing a race, `run` (a whole SERIALIZABLE transaction) runs again from the
 * start, so the tip is read again and the hash recomputed from it. Never a blind re-execution of the
 * same row (§06).
 */
export async function recomputeOnRace<T>(run: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await run();
    } catch (error) {
      const name = constraintOf(error);
      if (name === undefined || !RECOMPUTE.test(name) || attempt === ATTEMPTS) throw error;
      await delay(Math.random() * 10 * 2 ** attempt);
    }
  }
}

/** One transaction that appends, at SERIALIZABLE, recomputed when it loses a race. */
export function appendInTransaction<T>(pool: Pool, work: (tx: Tx) => Promise<T>): Promise<T> {
  return recomputeOnRace(() => transaction(pool, { isolation: 'SERIALIZABLE' }, work));
}

/** A chain header's ID and display ID, minted together (DM-00 §06). */
export function newChainId(at?: Date): { readonly chainId: string; readonly display: string } {
  const chainId = newUuidV7(at);
  return { chainId, display: toDisplayId('prov', chainId as Id<'prov'>) };
}
