import type {
  ProvenancePage,
  ProvenancePageContract,
  PublicGiRegistration,
  PublicMaker,
} from '@kalakar/contracts';
import type { Pool } from '@kalakar/db';
import { fromDisplayId, isDisplayId, toDisplayId, type Id } from '@kalakar/ids';
import { readReference } from '../domain/reference.js';

interface PageRow {
  piece_id: string;
  verification_ref: string;
  craft_id: string;
  cluster_id: string;
  public_display_name: string | null;
  public_village: string | null;
  public_story: string | null;
  is_withheld: boolean | null;
  withheld_reason: string | null;
}

/**
 * The public scan-a-tag page (task 1.43, DM-07 §08): one join, no page table. The maker comes from
 * the consented projection and nowhere else, so a withdrawn or erased maker becomes one calm
 * sentence and the rest of the page is unchanged. It never resolves a token and never reads a
 * payload key: neither is evidence, and neither is consented.
 */
export function provenancePage(pool: Pool): ProvenancePageContract {
  return {
    async verify(typed) {
      const reference = readReference(typed);
      if (reference === null) return null;
      const { rows } = await pool.query<PageRow>(
        `SELECT c.piece_id, c.verification_ref, c.craft_id, c.cluster_id, m.public_display_name,
                m.public_village, m.public_story, m.is_withheld, m.withheld_reason
           FROM app.provenance_chain c
           LEFT JOIN app.maker_public_projection m ON m.artisan_id = c.artisan_id
          WHERE c.verification_ref = $1`,
        [reference],
      );
      const [chain] = rows;
      if (chain === undefined) return null;
      const [links, gi, making] = await Promise.all([
        pool.query<{ event_type: string; occurred_at: Date; reason_code: string | null }>(
          `SELECT e.event_type, e.occurred_at, e.reason_code
             FROM app.provenance_event e
             JOIN app.provenance_event_type t ON t.event_type = e.event_type
            WHERE e.piece_id = $1 AND t.renders_on_public_page
            ORDER BY e.chain_seq`,
          [chain.piece_id],
        ),
        // A verified claim shows until a later row withdraws it (DM-07 §07's worked example).
        pool.query<{ gi_name: string; protected_scope: string }>(
          `SELECT g.gi_name, g.protected_scope
             FROM app.piece_gi_claim k
             JOIN app.gi_registration g ON g.gi_registration_id = k.gi_registration_id
            WHERE k.piece_id = $1 AND k.decision = 'verified'
              AND NOT EXISTS (SELECT 1 FROM app.piece_gi_claim w
                               WHERE w.supersedes_claim_id = k.gi_claim_id)
            ORDER BY k.claim_seq`,
          [chain.piece_id],
        ),
        pool.query<{ chain_seq: number; asset_ref: string; withheld: boolean }>(
          `SELECT e.chain_seq, e.asset_ref, w.asset_id IS NOT NULL AS withheld
             FROM app.provenance_event e
             LEFT JOIN app.withheld_asset w ON w.asset_id = e.asset_ref
            WHERE e.piece_id = $1 AND e.event_type = 'MakingRecorded'
            ORDER BY e.chain_seq`,
          [chain.piece_id],
        ),
      ]);
      const last = (type: string) => links.rows.filter((row) => row.event_type === type).at(-1);
      return {
        verificationRef: chain.verification_ref,
        piece: toDisplayId('piece', chain.piece_id as Id<'piece'>),
        craft: toDisplayId('craft', chain.craft_id as Id<'craft'>),
        clusterId: chain.cluster_id,
        maker: makerOf(chain),
        gi: gi.rows.map((row) => ({ giName: row.gi_name, protectedScope: row.protected_scope })),
        intakeAt: last('IntakeCaptured')?.occurred_at ?? null,
        qualityCheck: last('QualityCheckRecorded')?.reason_code ?? null,
        dispatchedAt: last('DispatchedToBuyer')?.occurred_at ?? null,
        making: making.rows.map((row) => ({
          seq: row.chain_seq,
          asset: toDisplayId('asset', row.asset_ref as Id<'asset'>),
          shown: !row.withheld,
        })),
        history: links.rows.map((row) => ({ type: row.event_type, occurredAt: row.occurred_at })),
      } satisfies ProvenancePage;
    },

    wellFormed: (typed) => readReference(typed) !== null,

    async registrationsOfCraft(craft) {
      if (!isDisplayId('craft', craft)) return [];
      const { rows } = await pool.query<{
        gi_name: string;
        registration_number: string;
        protected_scope: string;
        registered_proprietor: string;
        territory: string;
        status: PublicGiRegistration['status'];
        valid_until: string;
      }>(
        `SELECT gi_name, registration_number, protected_scope, registered_proprietor, territory,
                status, to_char(valid_until, 'YYYY-MM-DD') AS valid_until
           FROM app.gi_registration WHERE craft_id = $1 ORDER BY registered_on, registration_number`,
        [fromDisplayId('craft', craft)],
      );
      return rows.map((row) => ({
        giName: row.gi_name,
        registrationNumber: row.registration_number,
        protectedScope: row.protected_scope,
        registeredProprietor: row.registered_proprietor,
        territory: row.territory,
        status: row.status,
        validUntil: row.valid_until,
      }));
    },
  };
}

/** DM-07 §08's render states: shown, withheld (withdrawn or erased), or never consented. */
function makerOf(row: PageRow): PublicMaker {
  if (row.is_withheld === null) return { kind: 'none' };
  if (row.is_withheld || row.public_display_name === null) {
    return { kind: 'withheld', reason: row.withheld_reason ?? 'PRIVACY.CONSENT_WITHDRAWN' };
  }
  return {
    kind: 'shown',
    displayName: row.public_display_name,
    village: row.public_village,
    story: row.public_story,
  };
}
