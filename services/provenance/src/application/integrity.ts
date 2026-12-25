import type { Reader } from './append.js';
import { ProvenanceError } from '../domain/errors.js';

// The daily walk and the console must agree even when an entry is missing.
// The caller supplies c.piece_id. The aggregate always returns exactly one row.
export const chainCheck = `SELECT counts.events,
      least(app.verify_chain(c.piece_id),counts.gap,
        CASE WHEN counts.events=0 THEN 1 END) AS first_break
      FROM (
       SELECT count(*) AS events, (min(expected) FILTER (WHERE chain_seq<>expected))::integer AS gap
        FROM (SELECT chain_seq, row_number() OVER (ORDER BY chain_seq) AS expected
                FROM app.provenance_event WHERE piece_id=c.piece_id) positions
      ) counts`;

export async function firstBreak(tx: Reader, piece: string) {
  const { rows } = await tx.query<{ first_break: number | null }>(
    `SELECT checked.first_break FROM (SELECT $1::uuid AS piece_id) c
      CROSS JOIN LATERAL (${chainCheck}) checked`,
    [piece],
  );
  const result = rows[0];
  if (!result) throw new ProvenanceError('PROVENANCE.NOT_SAVED');
  return result.first_break;
}

export async function requireIntact(tx: Reader, piece: string) {
  if ((await firstBreak(tx, piece)) !== null) throw new ProvenanceError('PROVENANCE.CHAIN_BROKEN');
}
