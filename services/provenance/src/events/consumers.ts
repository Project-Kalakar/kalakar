import { writeAudit } from '@kalakar/audit';
import type { Pool, Tx } from '@kalakar/db';
import {
  AssetApproved,
  AssetWithdrawn,
  BatchDispatched,
  ItemDispatched,
  ItemReceived,
  PieceCreated,
  PieceReadyReported,
  PublicProfileChanged,
  QCFailed,
  QCPassed,
  VerificationReferenceMinted,
  rfc3339,
  type Envelope,
} from '@kalakar/events';
import { fromDisplayId, isDisplayId, parseDisplayId } from '@kalakar/ids';
import { consumer, writeOutbox, type Consumer } from '@kalakar/outbox';
import { systemAuthority, type Authority } from '@kalakar/permissions';
import {
  appendLink,
  chainOf,
  newChainId,
  recomputeOnRace,
  type ChainHeader,
  type Link,
} from '../application/append.js';
import { FORM, SERVICE } from '../application/deps.js';
import { ProvenanceError } from '../domain/errors.js';
import { mintReference } from '../domain/reference.js';

/** What the recorder acts under: never a person, never elevated (DM-00 §20). */
export function recorderAuthority(envelope: Envelope): Authority {
  return systemAuthority('system:provenance.recorder', 'provenance.record', {
    correlationId: envelope.correlation_id,
    causedBy: { event_id: envelope.event_id },
    isSynthetic: envelope.is_synthetic,
  });
}

/** A consumer whose effect appends: SERIALIZABLE, and run again from the new tip on a race. */
function appending(spec: Omit<Parameters<typeof consumer>[0], 'isolation'>): Consumer {
  const inner = consumer({ ...spec, isolation: 'SERIALIZABLE' });
  return { ...inner, handle: (envelope) => recomputeOnRace(() => inner.handle(envelope)) };
}

/** The upstream event's people, as a link may hold them: delegation only for a maker (§05). */
function peopleOf(envelope: Envelope): Pick<Link, 'actor' | 'onBehalfOf'> {
  const delegate = envelope.on_behalf_of;
  return {
    actor: envelope.actor,
    onBehalfOf: delegate !== null && isDisplayId('artisan', delegate) ? delegate : null,
  };
}

/** Appends one link caused by `envelope`, and records that the recorder did. */
export async function recordLink(
  tx: Tx,
  header: ChainHeader,
  link: Omit<Link, 'actor' | 'onBehalfOf' | 'sourceEventId' | 'supersedesEventId' | 'device'> & {
    readonly device?: Link['device'];
  },
  envelope: Envelope,
  authority: Authority,
): Promise<number> {
  const { seq } = await appendLink(
    tx,
    header,
    {
      ...link,
      ...peopleOf(envelope),
      device: link.device ?? null,
      sourceEventId: envelope.event_id,
      supersedesEventId: null,
    },
    authority.context,
  );
  await writeAudit(tx, FORM, {
    ...authority,
    serviceId: SERVICE,
    entityType: 'provenance_chain',
    entityId: header.display,
    action: 'link_recorded',
    change: {
      kind: 'create',
      after: { chain_seq: seq.toString(), event_type: link.eventType },
    },
  });
  return seq;
}

/**
 * DM-07 §10: a piece is created, so its record begins. The header and its verification reference
 * are minted, the PieceRegistered link written at position 1, and both events published, in one
 * transaction. The reference is drawn again if it ever collides; a reference is never reused.
 */
export function chainGenesis(pool: Pool): Consumer {
  return appending({
    group: 'provenance.chain_genesis',
    topic: PieceCreated.topic,
    eventTypes: [PieceCreated.eventType],
    pool,
    form: FORM,
    effect: async (tx, envelope) => {
      const piece = PieceCreated.read(envelope);
      const pieceId = fromDisplayId('piece', piece.piece_ref);
      if ((await chainOf(tx, pieceId)) !== undefined) return;
      const mintedAt = new Date();
      const { chainId, display } = newChainId(mintedAt);
      const header: ChainHeader = {
        chainId,
        display,
        pieceId,
        verificationRef: mintReference(),
        artisanId: fromDisplayId('artisan', piece.artisan_ref),
        craftId: fromDisplayId('craft', piece.craft_ref),
        clusterId: piece.cluster_ref,
        isSynthetic: envelope.is_synthetic,
        mintedAt,
      };
      await tx.query(
        `INSERT INTO app.provenance_chain
           (chain_id, display_id, piece_id, verification_ref, artisan_id, craft_id, cluster_id,
            is_synthetic, minted_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [
          header.chainId,
          header.display,
          header.pieceId,
          header.verificationRef,
          header.artisanId,
          header.craftId,
          header.clusterId,
          header.isSynthetic,
          header.mintedAt,
        ],
      );
      const authority = recorderAuthority(envelope);
      await writeOutbox(
        tx,
        FORM,
        VerificationReferenceMinted.topic,
        VerificationReferenceMinted.create({
          aggregateId: display,
          context: authority.context,
          occurredAt: mintedAt,
          payload: {
            piece_ref: piece.piece_ref,
            chain_ref: display,
            verification_ref: header.verificationRef,
            minted_at: rfc3339(mintedAt),
          },
        }),
      );
      await recordLink(
        tx,
        header,
        {
          eventType: 'PieceRegistered',
          reasonCode: null,
          assetRef: null,
          occurredAt: new Date(envelope.occurred_at),
          payload: { stock_posture: piece.stock_posture },
        },
        envelope,
        authority,
      );
    },
  });
}

interface ProjectionRow {
  is_withheld: boolean;
  vault_consent_seq: string;
}

/**
 * DM-07 §08 and §10: the maker's consented public fields, mirrored from Artisan and keyed on the
 * maker, so one withdrawal reaches every page at once. The mirror only moves forward: a change made
 * under an older consent than the one held is stale and changes nothing. When a shown maker is
 * withheld, every chain of theirs records that the page changed and why (MakerIdentityWithheld);
 * nothing about the person is written to the chain.
 */
export function makerProjection(pool: Pool): Consumer {
  return appending({
    group: 'provenance.maker_projection',
    topic: PublicProfileChanged.topic,
    eventTypes: [PublicProfileChanged.eventType],
    pool,
    form: FORM,
    effect: async (tx, envelope) => {
      const profile = PublicProfileChanged.read(envelope);
      const artisanId = fromDisplayId('artisan', envelope.aggregate_id);
      const seq = profile.consent_seq ?? 0;
      const name = profile.public_display_name;
      const { rows } = await tx.query<ProjectionRow>(
        `SELECT is_withheld, vault_consent_seq FROM app.maker_public_projection
          WHERE artisan_id = $1 FOR UPDATE`,
        [artisanId],
      );
      const [prior] = rows;
      if (prior !== undefined && BigInt(prior.vault_consent_seq) > BigInt(seq)) return;
      const authority = recorderAuthority(envelope);
      if (name !== null) {
        await tx.query(
          `INSERT INTO app.maker_public_projection
             (artisan_id, public_display_name, public_village, public_story, is_withheld,
              withheld_reason, vault_consent_seq)
           VALUES ($1, $2, $3, $4, false, NULL, $5)
           ON CONFLICT (artisan_id) DO UPDATE SET
             public_display_name = EXCLUDED.public_display_name,
             public_village = EXCLUDED.public_village, public_story = EXCLUDED.public_story,
             is_withheld = false, withheld_reason = NULL,
             vault_consent_seq = EXCLUDED.vault_consent_seq`,
          [artisanId, name, profile.public_village, profile.public_story, seq],
        );
      } else {
        // Never shown here: there is nothing to withhold, and no maker block (§08's "never
        // consented" is an absence, not a redaction).
        if (prior === undefined) return;
        const reason = profile.withheld_reason ?? 'PRIVACY.CONSENT_WITHDRAWN';
        await tx.query(
          `UPDATE app.maker_public_projection SET public_display_name = NULL,
             public_village = NULL, public_story = NULL, is_withheld = true,
             withheld_reason = $2, vault_consent_seq = $3
           WHERE artisan_id = $1`,
          [artisanId, reason, seq],
        );
        if (!prior.is_withheld) await withholdOnEveryChain(tx, artisanId, reason, envelope);
      }
      await writeAudit(tx, FORM, {
        ...authority,
        serviceId: SERVICE,
        entityType: 'maker_public_projection',
        entityId: envelope.aggregate_id,
        action: 'applied',
        change: { kind: 'command' },
      });
    },
  });
}

async function withholdOnEveryChain(
  tx: Tx,
  artisanId: string,
  reason: string,
  envelope: Envelope,
): Promise<void> {
  const { rows } = await tx.query<{ piece_id: string }>(
    `SELECT piece_id FROM app.provenance_chain WHERE artisan_id = $1 ORDER BY piece_id`,
    [artisanId],
  );
  const authority = recorderAuthority(envelope);
  for (const { piece_id: pieceId } of rows) {
    const header = await chainOf(tx, pieceId);
    if (header === undefined) continue;
    await recordLink(
      tx,
      header,
      {
        eventType: 'MakerIdentityWithheld',
        reasonCode: reason,
        assetRef: null,
        occurredAt: new Date(envelope.occurred_at),
        payload: {},
      },
      envelope,
      authority,
    );
  }
}

const isPieceWorkInProgress = (subject: { usage: string; subject_kind: string }) =>
  subject.usage === 'work_in_progress' && subject.subject_kind === 'piece';

/**
 * DM-07 §10 (rev. 1.1): a work-in-progress picture of a piece passed Media's review, so the piece's
 * chain records the making it shows, citing the asset. Every other usage is acknowledged and
 * ignored. A picture of a piece whose chain has not begun waits for it: the two topics are not
 * ordered, and after ten tries the relay parks it (§12).
 */
export function makingRecorded(pool: Pool): Consumer {
  return appending({
    group: 'provenance.making_recorded',
    topic: AssetApproved.topic,
    eventTypes: [AssetApproved.eventType],
    pool,
    form: FORM,
    effect: async (tx, envelope) => {
      const asset = AssetApproved.read(envelope);
      if (!isPieceWorkInProgress(asset)) return;
      const header = await chainOf(tx, asset.subject_id);
      if (header === undefined) throw new ProvenanceError('PROVENANCE.NO_CHAIN');
      await recordLink(
        tx,
        header,
        {
          eventType: 'MakingRecorded',
          reasonCode: null,
          assetRef: parseDisplayId(envelope.aggregate_id).id,
          occurredAt: new Date(envelope.occurred_at),
          payload: {},
        },
        envelope,
        recorderAuthority(envelope),
      );
    },
  });
}

/**
 * DM-07 §08 (T-07.10): Media withdrew a work-in-progress picture of a piece, so the page says "image
 * withheld" wherever the chain cites it, and the chain stays exactly as it was. AssetErased, the
 * table's other source, cannot be published before task 2.51 (decision 0040), so it is wired then.
 */
export function withheldAssets(pool: Pool): Consumer {
  return consumer({
    group: 'provenance.withheld_assets',
    topic: AssetWithdrawn.topic,
    eventTypes: [AssetWithdrawn.eventType],
    pool,
    form: FORM,
    isolation: 'READ COMMITTED',
    effect: async (tx, envelope) => {
      const asset = AssetWithdrawn.read(envelope);
      if (!isPieceWorkInProgress(asset)) return;
      const { rowCount } = await tx.query(
        `INSERT INTO app.withheld_asset (asset_id, withheld_state, reason_code, source_event_id)
         VALUES ($1, 'withdrawn', $2, $3) ON CONFLICT (asset_id) DO NOTHING`,
        [parseDisplayId(envelope.aggregate_id).id, asset.reason_code, envelope.event_id],
      );
      if (rowCount === 0) return;
      await writeAudit(tx, FORM, {
        ...recorderAuthority(envelope),
        serviceId: SERVICE,
        entityType: 'withheld_asset',
        entityId: envelope.aggregate_id,
        action: 'withheld',
        change: { kind: 'create', after: { reason_code: asset.reason_code } },
      });
    },
  });
}

/**
 * DM-07 §10: a maker reported a piece ready in the village, so its chain records it, carrying the
 * phone's own time and its clock's offset through unchanged. ReadinessReported is field-observed
 * (DM-07 §03): only a report a phone timed can be one, so a report made in the console, which no
 * device timed, is acknowledged and not written (R-0018). A not-ready report is not a provenance
 * fact either: nothing happened to the object.
 */
export function readinessReported(pool: Pool): Consumer {
  return appending({
    group: 'provenance.readiness',
    topic: PieceReadyReported.topic,
    eventTypes: [PieceReadyReported.eventType],
    pool,
    form: FORM,
    effect: async (tx, envelope) => {
      const report = PieceReadyReported.read(envelope);
      const deviceAt = envelope.client_occurred_at;
      if (!report.ready || deviceAt === null || report.clock_offset_ms === null) return;
      const header = await chainOf(tx, fromDisplayId('piece', report.piece_ref));
      if (header === undefined) throw new ProvenanceError('PROVENANCE.NO_CHAIN');
      await recordLink(
        tx,
        header,
        {
          eventType: 'ReadinessReported',
          reasonCode: null,
          assetRef: null,
          occurredAt: new Date(envelope.occurred_at),
          device: { occurredAt: new Date(deviceAt), clockOffsetMs: report.clock_offset_ms },
          payload: { report_seq: report.report_seq },
        },
        envelope,
        recorderAuthority(envelope),
      );
    },
  });
}

/**
 * DM-07 §10: a batch left its cluster, so every piece on its manifest has a BatchDeparted link:
 * custody passed from the maker to the platform. It carries the departure's own phone time and how
 * far out that phone was (DM-00 §07). One event, one transaction: a batch departs whole.
 */
export function batchDeparted(pool: Pool): Consumer {
  return appending({
    group: 'provenance.batch_departed',
    topic: BatchDispatched.topic,
    eventTypes: [BatchDispatched.eventType],
    pool,
    form: FORM,
    effect: async (tx, envelope) => {
      const batch = BatchDispatched.read(envelope);
      const deviceAt = envelope.client_occurred_at;
      // A departure is always timed by a phone (decision 0073); one that is not is no link (R-0018).
      if (deviceAt === null) throw new ProvenanceError('PROVENANCE.NO_DEVICE_TIME');
      const authority = recorderAuthority(envelope);
      const pieces = batch.lines.map((line) => fromDisplayId('piece', line.piece_ref)).sort();
      for (const pieceId of pieces) {
        const header = await chainOf(tx, pieceId);
        if (header === undefined) throw new ProvenanceError('PROVENANCE.NO_CHAIN');
        await recordLink(
          tx,
          header,
          {
            eventType: 'BatchDeparted',
            reasonCode: null,
            assetRef: null,
            occurredAt: new Date(envelope.occurred_at),
            device: { occurredAt: new Date(deviceAt), clockOffsetMs: batch.clock_offset_ms },
            payload: { batch_ref: batch.batch_ref, transport_mode: batch.transport_mode },
          },
          envelope,
          authority,
        );
      }
    },
  });
}

/**
 * DM-07 §10: what the hub did with a piece, on its chain. Received: IntakeCaptured, with the tablet's
 * own time. Inspected: QualityCheckRecorded, its outcome in the reason code, one for every attempt.
 * Handed over: DispatchedToBuyer. Each is on the public page, as DM-07 §03 marks them.
 */
export function hubRecorded(pool: Pool): Consumer {
  return appending({
    group: 'provenance.hub_record',
    topic: ItemReceived.topic,
    eventTypes: [
      ItemReceived.eventType,
      QCPassed.eventType,
      QCFailed.eventType,
      ItemDispatched.eventType,
    ],
    pool,
    form: FORM,
    effect: async (tx, envelope) => {
      const header = await chainOf(tx, fromDisplayId('piece', envelope.aggregate_id));
      if (header === undefined) throw new ProvenanceError('PROVENANCE.NO_CHAIN');
      const link = hubLink(envelope);
      await recordLink(
        tx,
        header,
        { assetRef: null, occurredAt: new Date(envelope.occurred_at), ...link },
        envelope,
        recorderAuthority(envelope),
      );
    },
  });
}

function hubLink(
  envelope: Envelope,
): Pick<Link, 'eventType' | 'reasonCode' | 'payload'> & { readonly device?: Link['device'] } {
  switch (envelope.event_type) {
    case ItemReceived.eventType: {
      const received = ItemReceived.read(envelope);
      // An intake is always timed by a tablet (decision 0075); one that is not is no link (R-0018).
      if (envelope.client_occurred_at === null) {
        throw new ProvenanceError('PROVENANCE.NO_DEVICE_TIME');
      }
      return {
        eventType: 'IntakeCaptured',
        reasonCode: null,
        device: {
          occurredAt: new Date(envelope.client_occurred_at),
          clockOffsetMs: received.clock_offset_ms,
        },
        payload: { hub_code: received.hub_code, condition: received.condition },
      };
    }
    case ItemDispatched.eventType:
      ItemDispatched.read(envelope);
      return { eventType: 'DispatchedToBuyer', reasonCode: null, payload: {} };
    default: {
      const seen = envelope.event_type === QCPassed.eventType ? QCPassed : QCFailed;
      const { reason_code: reasonCode, attempt_no: attempt, qc_ref: ref } = seen.read(envelope);
      return {
        eventType: 'QualityCheckRecorded',
        reasonCode,
        payload: { qc_ref: ref, attempt_no: attempt },
      };
    }
  }
}
