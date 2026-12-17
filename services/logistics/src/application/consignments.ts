import { writeAudit } from '@kalakar/audit';
import {
  CONSIGNMENT_ENDINGS,
  type ConsignmentView,
  type LogisticsContract,
  type ParcelOwner,
} from '@kalakar/contracts';
import { constraintOf, transaction } from '@kalakar/db';
import { ConsignmentStatusChanged, rfc3339 } from '@kalakar/events';
import { fromDisplayId, isDisplayId, isUuidV7 } from '@kalakar/ids';
import { writeOutbox } from '@kalakar/outbox';
import { authorise, type Authority, type Caller } from '@kalakar/permissions';
import { LogisticsError } from '../domain/errors.js';
import { FORM, SERVICE, type LogisticsDeps } from './deps.js';
import { codesFor, desk, type Reader } from './shared.js';
import { moveConsignment, timeline, type ConsignmentRow } from './tracking.js';

const AWB = /^[A-Z0-9-]{6,24}$/;
const COURIER = /^[A-Z][A-Z0-9_]{1,15}$/;
const PINCODE = /^[1-9][0-9]{5}$/;
const PAISE = /^[1-9][0-9]{0,14}$/;
const INT_MAX = 2_147_483_647;

interface ParcelRow extends ConsignmentRow {
  courier_id: string;
  destination_pincode: string;
  terminal_reason: string | null;
  length_mm: number;
  width_mm: number;
  height_mm: number;
  actual_weight_g: number;
  volumetric_weight_g: number;
  chargeable_weight_g: number;
  quoted_freight_minor: bigint;
  label_generated_at: Date;
  handed_over_at: Date | null;
}

const fromParcel = `SELECT c.consignment_id, c.shipment_ref, c.corporate_delivery_id,
  c.corporate_order_ref, k.courier_code, c.courier_id, c.awb, c.status, c.terminal_reason,
  c.destination_pincode, c.length_mm, c.width_mm, c.height_mm, c.actual_weight_g,
  c.volumetric_weight_g, c.chargeable_weight_g, c.quoted_freight_minor, c.label_generated_at,
  c.handed_over_at FROM app.consignment c JOIN app.courier k USING (courier_id)`;

const ownerOf = (row: ConsignmentRow): ParcelOwner => {
  if (row.shipment_ref !== null) return { kind: 'shipment', shipment: row.shipment_ref };
  if (row.corporate_delivery_id === null || row.corporate_order_ref === null) {
    throw new Error('a consignment without an owner');
  }
  return {
    kind: 'corporate',
    delivery: row.corporate_delivery_id,
    order: row.corporate_order_ref,
  };
};

const whole = (value: number) => Number.isSafeInteger(value) && value > 0 && value <= INT_MAX;

/** The whole number of grams mm³ ÷ divisor comes to, rounded up: DM-08 §08's own arithmetic. */
export function volumetricWeightG(
  size: { readonly length: number; readonly width: number; readonly height: number },
  divisor: number,
): number {
  const volume = BigInt(size.length) * BigInt(size.width) * BigInt(size.height);
  return Number((volume + BigInt(divisor) - 1n) / BigInt(divisor));
}

/** The divisor a rate card carries; a card without one cannot price a parcel. */
function divisorOf(body: unknown): number {
  const value: unknown =
    typeof body === 'object' && body !== null && 'volumetric_divisor' in body
      ? body.volumetric_divisor
      : undefined;
  if (typeof value !== 'number' || !whole(value)) {
    throw new LogisticsError('LOGISTICS.BAD_RATE_CARD');
  }
  return value;
}

/**
 * The carrier's record of a parcel (task 2.03, DM-08 §10), known by its courier and tracking number.
 * What it was priced and checked under is pinned on the row, so no later card or sync changes it.
 */
export function consignments(deps: LogisticsDeps): Pick<
  LogisticsContract,
  'recordLabel' | 'findParcel' | 'recentParcels' | 'endConsignment' | 'batchTimeline'
> & {
  /** For a system's own parcel (the stand-in courier); never on the contract. */
  readonly labelAs: (
    authority: Authority,
    input: Parameters<LogisticsContract['recordLabel']>[1],
  ) => Promise<ConsignmentView>;
} {
  const { pool, now, batchFor } = desk(deps);

  const out = async (db: Reader, row: ParcelRow): Promise<ConsignmentView> => ({
    consignment: row.consignment_id,
    owner: ownerOf(row),
    courier: row.courier_code,
    awb: row.awb,
    destinationPincode: row.destination_pincode,
    status: row.status,
    reasonCode: row.terminal_reason,
    dimensionsMm: { length: row.length_mm, width: row.width_mm, height: row.height_mm },
    actualWeightG: row.actual_weight_g,
    volumetricWeightG: row.volumetric_weight_g,
    chargeableWeightG: row.chargeable_weight_g,
    freightMinor: row.quoted_freight_minor.toString(),
    labelledAt: row.label_generated_at,
    handedOverAt: row.handed_over_at,
    timeline: await timeline(db, { consignment: row.consignment_id }),
  });

  const parcel = async (db: Reader, id: string, lock = ''): Promise<ParcelRow | undefined> => {
    const { rows } = await db.query<ParcelRow>(
      `${fromParcel} WHERE c.consignment_id = $1 ${lock}`,
      [id],
    );
    return rows[0];
  };

  /** Hub work: no cluster is involved, so the permission is asked without one. */
  const handler = async (caller: Caller) => {
    const authority = await authorise(deps.access(), { caller, permission: 'hub.dispatch' });
    if (deps.production && authority.context.isSynthetic) {
      throw new LogisticsError('LOGISTICS.TEST_ACCOUNT');
    }
    return authority;
  };

  /** A parcel's label under an authority already checked: a person's, or the stand-in courier's. */
  const labelAs = async (
    authority: Authority,
    input: Parameters<LogisticsContract['recordLabel']>[1],
  ): Promise<ConsignmentView> => {
    const { owner, dimensionsMm: size } = input;
    const awb = input.awb.trim().toUpperCase();
    const known =
      owner.kind === 'shipment'
        ? isDisplayId('shipment', owner.shipment)
        : isUuidV7(owner.delivery) && isDisplayId('corpord', owner.order);
    if (
      !isUuidV7(input.consignment) ||
      !known ||
      !COURIER.test(input.courier) ||
      !AWB.test(awb) ||
      !PINCODE.test(input.destinationPincode) ||
      ![size.length, size.width, size.height, input.weightG].every(whole) ||
      !PAISE.test(input.freightMinor)
    ) {
      throw new LogisticsError('LOGISTICS.BAD_ENTRY');
    }
    const at = now();
    const same = (row: ParcelRow) => {
      const held = ownerOf(row);
      return (
        JSON.stringify(held) === JSON.stringify(owner) &&
        row.courier_code === input.courier &&
        row.awb === awb &&
        row.actual_weight_g === input.weightG &&
        row.destination_pincode === input.destinationPincode
      );
    };
    try {
      await transaction(pool, { isolation: 'READ COMMITTED' }, async (tx) => {
        const earlier = await parcel(tx, input.consignment);
        if (earlier !== undefined) {
          if (same(earlier)) return;
          throw new LogisticsError('LOGISTICS.CONFLICT');
        }
        const { rows: couriers } = await tx.query<{ id: string; active: boolean }>(
          'SELECT courier_id AS id, is_active AS active FROM app.courier WHERE courier_code = $1',
          [input.courier],
        );
        const [courier] = couriers;
        if (courier?.active !== true) throw new LogisticsError('LOGISTICS.UNKNOWN_COURIER');
        // In force: not a draft, and its range holds this instant. The row is pinned for good.
        const { rows: cards } = await tx.query<{ id: string; body: unknown }>(
          `SELECT rule_version_id AS id, body FROM app.rate_card_version
            WHERE rule_set = $1 AND status <> 'draft' AND effective_from <= $2
              AND (effective_to IS NULL OR effective_to > $2)`,
          [`logistics.rate_card.${input.courier.toLowerCase()}`, at],
        );
        const [card] = cards;
        if (card === undefined) throw new LogisticsError('LOGISTICS.NO_RATE_CARD');
        const { rows: syncs } = await tx.query<{ id: string }>(
          `SELECT serviceability_sync_id AS id FROM app.serviceability_sync
            ORDER BY completed_at DESC LIMIT 1`,
        );
        const [sync] = syncs;
        if (sync === undefined) throw new LogisticsError('LOGISTICS.NO_SERVICEABILITY');
        if (input.checked === 'local_master') {
          const { rowCount } = await tx.query(
            `SELECT 1 FROM app.pincode_serviceability
              WHERE pincode = $1 AND courier_id = $2 AND is_serviceable`,
            [input.destinationPincode, courier.id],
          );
          if (rowCount !== 1) throw new LogisticsError('LOGISTICS.NOT_SERVICEABLE');
        }
        const divisor = divisorOf(card.body);
        const volumetric = volumetricWeightG(size, divisor);
        if (!whole(volumetric)) throw new LogisticsError('LOGISTICS.BAD_ENTRY');
        const shipment = owner.kind === 'shipment' ? owner.shipment : null;
        await tx.query(
          `INSERT INTO app.consignment (consignment_id, shipment_id, shipment_ref,
             corporate_delivery_id, corporate_order_ref, courier_id, awb, destination_pincode,
             serviceability_checked_sync_id, serviceability_check_mode, rate_card_version_id,
             length_mm, width_mm, height_mm, actual_weight_g, volumetric_divisor,
             volumetric_weight_g, chargeable_weight_g, quoted_freight_minor, label_generated_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17,
                   $18, $19, $20)`,
          [
            input.consignment,
            shipment === null ? null : fromDisplayId('shipment', shipment),
            shipment,
            owner.kind === 'corporate' ? owner.delivery : null,
            owner.kind === 'corporate' ? owner.order : null,
            courier.id,
            awb,
            input.destinationPincode,
            sync.id,
            input.checked,
            card.id,
            size.length,
            size.width,
            size.height,
            input.weightG,
            divisor,
            volumetric,
            Math.max(input.weightG, volumetric),
            input.freightMinor,
            at,
          ],
        );
        await writeOutbox(
          tx,
          FORM,
          ConsignmentStatusChanged.topic,
          ConsignmentStatusChanged.create({
            aggregateId: owner.kind === 'shipment' ? owner.shipment : owner.order,
            context: authority.context,
            payload: {
              consignment_ref: input.consignment,
              courier_code: input.courier,
              awb,
              corporate_delivery_ref: owner.kind === 'corporate' ? owner.delivery : null,
              from_status: null,
              status: 'label_generated',
              reason_code: null,
              occurred_at: rfc3339(at),
            },
          }),
        );
        await writeAudit(tx, FORM, {
          ...authority,
          serviceId: SERVICE,
          entityType: 'consignment',
          entityId: input.consignment,
          action: 'labelled',
          change: {
            kind: 'create',
            after: {
              courier: input.courier,
              awb_id: awb,
              chargeable_weight_g: Math.max(input.weightG, volumetric).toString(),
              freight_minor: input.freightMinor,
            },
          },
        });
      });
    } catch (error) {
      const refusal = constraintOf(error);
      if (refusal === 'consignment_awb_uq') throw new LogisticsError('LOGISTICS.AWB_TAKEN');
      if (
        refusal === 'consignment_shipment_uq' ||
        refusal === 'consignment_corporate_delivery_uq'
      ) {
        throw new LogisticsError('LOGISTICS.HAS_PARCEL');
      }
      throw error;
    }
    const saved = await parcel(pool, input.consignment);
    if (saved === undefined) throw new LogisticsError('LOGISTICS.UNKNOWN_PARCEL');
    return out(pool, saved);
  };

  return {
    recordLabel: async (caller, input) => labelAs(await handler(caller), input),

    labelAs,

    async findParcel(caller, awb) {
      await authorise(deps.access(), { caller, permission: 'batch.view' });
      const asked = awb.trim().toUpperCase();
      if (!AWB.test(asked)) return [];
      const { rows } = await pool.query<ParcelRow>(
        `${fromParcel} WHERE c.awb = $1 ORDER BY c.label_generated_at DESC, c.consignment_id`,
        [asked],
      );
      return Promise.all(rows.map((row) => out(pool, row)));
    },

    async recentParcels(caller) {
      await authorise(deps.access(), { caller, permission: 'batch.view' });
      const { rows } = await pool.query<ParcelRow>(
        `${fromParcel} ORDER BY c.label_generated_at DESC, c.consignment_id DESC LIMIT 200`,
      );
      return Promise.all(rows.map((row) => out(pool, row)));
    },

    async endConsignment(caller, { consignment, ending, reasonCode }) {
      if (!isUuidV7(consignment) || !CONSIGNMENT_ENDINGS.includes(ending)) {
        throw new LogisticsError('LOGISTICS.BAD_ENTRY');
      }
      const authority = await handler(caller);
      if (!codesFor(authority).shipment.includes(reasonCode)) {
        throw new LogisticsError('LOGISTICS.CODE_UNKNOWN');
      }
      await transaction(pool, { isolation: 'READ COMMITTED' }, async (tx) => {
        const row = await parcel(tx, consignment, 'FOR UPDATE OF c');
        if (row === undefined) throw new LogisticsError('LOGISTICS.UNKNOWN_PARCEL');
        if (row.status === ending && row.terminal_reason === reasonCode) return;
        // Only a parcel the carrier has can come back or be lost; delivered is an end of its own.
        if (row.status !== 'handed_over' && row.status !== 'in_transit') {
          throw new LogisticsError('LOGISTICS.WRONG_STATE');
        }
        await moveConsignment(tx, row, authority, ending, { occurredAt: now(), reasonCode });
      });
      const saved = await parcel(pool, consignment);
      if (saved === undefined) throw new LogisticsError('LOGISTICS.UNKNOWN_PARCEL');
      return out(pool, saved);
    },

    async batchTimeline(caller, batch) {
      const { row } = await batchFor(caller, batch, 'batch.view');
      return timeline(pool, { batch: row.batch_id });
    },
  };
}
