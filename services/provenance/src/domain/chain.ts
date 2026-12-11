import { chainHash } from '@kalakar/events';

/**
 * DM-07 §06's hashed field set v1: twelve fields, in this order. Nothing else on a row is evidence,
 * so nothing else is read by the public page (`payload` least of all). The database recomputes the
 * same bytes in `app.provenance_canonical` and refuses a row whose hash differs, so the two
 * implementations cannot drift without every append failing.
 */
export interface HashedFields {
  readonly pieceId: string;
  readonly chainSeq: number;
  readonly eventType: string;
  readonly reasonCode: string | null;
  readonly actor: string;
  readonly onBehalfOf: string | null;
  readonly artisanId: string;
  readonly craftId: string;
  readonly artisanNameToken: string | null;
  readonly assetRef: string | null;
  readonly observationConfidence: 'reported' | 'confirmed';
  readonly occurredAt: Date;
}

/** `row_hash` = SHA-256(previous hash, when there is one, then the canonical record). */
export function rowHash(previous: Buffer | null, fields: HashedFields): Buffer {
  return chainHash(previous, [
    fields.pieceId.toLowerCase(),
    fields.chainSeq,
    fields.eventType,
    fields.reasonCode,
    fields.actor,
    fields.onBehalfOf,
    fields.artisanId.toLowerCase(),
    fields.craftId.toLowerCase(),
    fields.artisanNameToken,
    fields.assetRef?.toLowerCase() ?? null,
    fields.observationConfidence,
    fields.occurredAt,
  ]);
}
