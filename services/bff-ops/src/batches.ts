import {
  CLUSTER_RHYTHM,
  HUB_DESK,
  LOGISTICS_DESK,
  type BatchDetail,
  type BatchView,
  type ConsignmentView,
  type ContractResolver,
  type DiscrepancyView,
  type TrackingLine,
} from '@kalakar/contracts';
import type { OpsOutput } from '@kalakar/contracts/ops';
import type { Caller } from '@kalakar/permissions';
import { operation, staffCaller, type Route } from './operation.js';
import { shopWords } from './words.js';

type BatchOut = OpsOutput<'batches'>[number];
const iso = (at: Date): string => at.toISOString();
const isoOrNull = (at: Date | null): string | null => at?.toISOString() ?? null;

const trackingOut = (line: TrackingLine) => ({
  ...line,
  occurredAt: iso(line.occurredAt),
  recordedAt: iso(line.recordedAt),
});
const discrepancyOut = (one: DiscrepancyView) => ({
  ...one,
  dueAt: iso(one.dueAt),
  resolvedAt: isoOrNull(one.resolvedAt),
  raisedAt: iso(one.raisedAt),
});
const batchOut = (batch: BatchView, clusterName: string, booked: number): BatchOut => ({
  batch: batch.batch,
  clusterId: batch.clusterId,
  clusterName,
  departure: batch.departure,
  departureDate: batch.departureDate,
  state: batch.state,
  reasonCode: batch.reasonCode,
  transportMode: batch.transportMode,
  carrierNote: batch.carrierNote,
  lineCount: batch.lineCount,
  booked,
  openDiscrepancies: batch.openDiscrepancies,
  freightMinor: batch.freightMinor,
  sealedAt: isoOrNull(batch.sealedAt),
  dispatchedAt: isoOrNull(batch.dispatchedAt),
  arrivedAt: isoOrNull(batch.arrivedAt),
  reconciledAt: isoOrNull(batch.reconciledAt),
  closedAt: isoOrNull(batch.closedAt),
});
const shipmentOut = (parcel: ConsignmentView): OpsOutput<'endShipment'> => ({
  consignment: parcel.consignment,
  owner: parcel.owner.kind === 'shipment' ? parcel.owner.shipment : parcel.owner.order,
  courier: parcel.courier,
  awb: parcel.awb,
  destinationPincode: parcel.destinationPincode,
  status: parcel.status,
  reasonCode: parcel.reasonCode,
  chargeableWeightG: parcel.chargeableWeightG,
  freightMinor: parcel.freightMinor,
  labelledAt: iso(parcel.labelledAt),
  handedOverAt: isoOrNull(parcel.handedOverAt),
  timeline: parcel.timeline.map(trackingOut),
});

const clusterNames = async (contracts: ContractResolver) => {
  const clusters = await contracts.resolve(CLUSTER_RHYTHM).clusters();
  return new Map(clusters.map(({ id, name }) => [id, name]));
};

/** Batches with their cluster's name and how many of their pieces the hub has booked in. */
export async function batchesOut(
  contracts: ContractResolver,
  caller: Caller,
  clusterId: string | null,
): Promise<BatchOut[]> {
  const found = await contracts.resolve(LOGISTICS_DESK).batches(caller, clusterId);
  const [names, booked] = await Promise.all([
    clusterNames(contracts),
    contracts.resolve(HUB_DESK).bookedFrom(
      caller,
      found.map(({ batch }) => batch),
    ),
  ]);
  return found.map((batch) =>
    batchOut(
      batch,
      names.get(batch.clusterId) ?? batch.clusterId,
      booked.filter((one) => one.batch === batch.batch).length,
    ),
  );
}

/**
 * Batches, their calendar and the parcels that leave (tasks 2.18, 2.20). Every change answers with
 * the whole batch as it stands afterwards.
 */
export function batchRoutes(contracts: ContractResolver): readonly Route[] {
  const desk = () => contracts.resolve(LOGISTICS_DESK);

  const whole = async (caller: Caller, batch: BatchDetail): Promise<OpsOutput<'batch'>> => {
    const [names, booked, timeline] = await Promise.all([
      clusterNames(contracts),
      contracts.resolve(HUB_DESK).bookedFrom(caller, [batch.batch]),
      desk().batchTimeline(caller, batch.batch),
    ]);
    const here = new Set(booked.map(({ piece }) => piece));
    return {
      ...batchOut(batch, names.get(batch.clusterId) ?? batch.clusterId, here.size),
      lines: batch.lines.map((line) => ({
        line: line.line,
        piece: line.piece,
        artisan: line.artisan,
        kind: line.kind,
        weightG: line.weightG,
        receiptRef: line.receiptRef,
        outcome: line.outcome,
        checkedAt: isoOrNull(line.checkedAt),
        note: line.note,
        freightMinor: line.freightMinor,
        stopped: line.stopped,
        booked: here.has(line.piece),
      })),
      discrepancies: batch.discrepancies.map(discrepancyOut),
      freight: batch.freight.map((cost) => ({ ...cost, recordedAt: iso(cost.recordedAt) })),
      timeline: timeline.map(trackingOut),
    };
  };
  const seen = async (caller: Caller, batch: string) => ({
    body: await whole(caller, await desk().viewBatch(caller, batch)),
  });
  const given = async (caller: Caller, batch: BatchDetail) => ({
    body: await whole(caller, batch),
  });

  return [
    operation('clusters', async () => ({
      body: [...(await contracts.resolve(CLUSTER_RHYTHM).clusters())],
    })),
    operation('codes', async (_input, _request, caller) => {
      const who = staffCaller(caller);
      const [codes, closures, hub] = await Promise.all([
        desk().batchCodes(who),
        desk().closureCodes(who),
        contracts.resolve(HUB_DESK).hubCodes(who),
      ]);
      return {
        body: {
          batch: [...codes.batch],
          discrepancy: [...codes.discrepancy],
          shipment: [...codes.shipment],
          closure: [...closures.reasons],
          hub: [...hub.resolutions],
          synthetic: codes.synthetic,
        },
      };
    }),
    operation('batches', async ({ clusterId }, _request, caller) => ({
      body: await batchesOut(contracts, staffCaller(caller), clusterId),
    })),
    operation('batch', ({ batch }, _request, caller) => seen(staffCaller(caller), batch)),
    operation('calendar', async (_input, _request, caller) => {
      const who = staffCaller(caller);
      const clusters = await contracts.resolve(CLUSTER_RHYTHM).clusters();
      const body = await Promise.all(
        clusters.map(async (cluster) => {
          const { closures, departures } = await desk().calendar(who, cluster.id);
          return {
            cluster,
            closures: closures.map((one) => ({ ...one, recordedAt: iso(one.recordedAt) })),
            departures: departures.map(({ departure, date, status, reasonCode }) => ({
              departure,
              date,
              status,
              reasonCode,
            })),
          };
        }),
      );
      return { body };
    }),
    operation('recordClosure', async (input, _request, caller) => {
      await desk().recordClosure(staffCaller(caller), input);
      return { body: null };
    }),
    operation('changeClosure', async (input, _request, caller) => {
      await desk().changeClosure(staffCaller(caller), input);
      return { body: null };
    }),
    operation('removeClosure', async ({ closure }, _request, caller) => {
      await desk().removeClosure(staffCaller(caller), closure);
      return { body: null };
    }),
    operation('travelCandidates', async ({ batch }, _request, caller) => {
      const found = await desk().travelCandidates(staffCaller(caller), batch);
      const words = await shopWords(contracts, found[0]?.isSynthetic ?? false);
      return {
        body: found.map(({ piece, artisan, craft, weightG }) => ({
          piece,
          artisan,
          craftName: words.craft(craft),
          title: words.title(piece),
          weightG,
        })),
      };
    }),
    operation('createBatch', async (input, _request, caller) => {
      const who = staffCaller(caller);
      return seen(who, (await desk().createBatch(who, input)).batch);
    }),
    operation('openBatch', async ({ batch }, _request, caller) => {
      const who = staffCaller(caller);
      await desk().openBatch(who, batch);
      return seen(who, batch);
    }),
    operation('abandonBatch', async (input, _request, caller) => {
      const who = staffCaller(caller);
      await desk().abandonBatch(who, input);
      return seen(who, input.batch);
    }),
    operation('addLine', async (input, _request, caller) => {
      const who = staffCaller(caller);
      return given(who, await desk().addLine(who, input));
    }),
    operation('removeLine', async (input, _request, caller) => {
      const who = staffCaller(caller);
      return given(who, await desk().removeLine(who, input));
    }),
    operation('sealBatch', async ({ batch }, _request, caller) => {
      const who = staffCaller(caller);
      await desk().sealBatch(who, batch);
      return seen(who, batch);
    }),
    operation('dispatchBatch', async ({ batch, device }, _request, caller) => {
      const who = staffCaller(caller);
      await desk().dispatchBatch(who, {
        batch,
        device: { occurredAt: new Date(device.occurredAt), clockAt: new Date(device.clockAt) },
      });
      return seen(who, batch);
    }),
    operation('confirmTransit', async ({ batch }, _request, caller) => {
      const who = staffCaller(caller);
      await desk().confirmTransit(who, batch);
      return seen(who, batch);
    }),
    operation('recordArrival', async ({ batch }, _request, caller) => {
      const who = staffCaller(caller);
      await desk().recordArrival(who, batch);
      return seen(who, batch);
    }),
    operation('checkLine', async (input, _request, caller) => {
      const who = staffCaller(caller);
      return given(
        who,
        await desk().checkLine(
          who,
          input.outcome === 'matched' ? input : { ...input, dueAt: new Date(input.dueAt) },
        ),
      );
    }),
    operation('recordUnexpected', async ({ dueAt, ...input }, _request, caller) => {
      const who = staffCaller(caller);
      return given(who, await desk().recordUnexpected(who, { ...input, dueAt: new Date(dueAt) }));
    }),
    operation('settleDiscrepancy', async (input, _request, caller) => {
      const who = staffCaller(caller);
      return given(who, await desk().settleDiscrepancy(who, input));
    }),
    operation('completeReconciliation', async ({ batch }, _request, caller) => {
      const who = staffCaller(caller);
      await desk().completeReconciliation(who, batch);
      return seen(who, batch);
    }),
    operation('recordFreight', async (input, _request, caller) => {
      const who = staffCaller(caller);
      return given(who, await desk().recordFreight(who, input));
    }),
    operation('removeFreight', async (input, _request, caller) => {
      const who = staffCaller(caller);
      return given(who, await desk().removeFreight(who, input));
    }),
    operation('closeBatch', async (input, _request, caller) => {
      const who = staffCaller(caller);
      return given(who, await desk().closeBatch(who, input));
    }),
    operation('shipments', async (_input, _request, caller) => ({
      body: (await desk().recentParcels(staffCaller(caller))).map(shipmentOut),
    })),
    operation('endShipment', async (input, _request, caller) => ({
      body: shipmentOut(await desk().endConsignment(staffCaller(caller), input)),
    })),
  ];
}
