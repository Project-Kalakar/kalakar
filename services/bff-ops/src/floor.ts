import {
  CLUSTER_RHYTHM,
  HUB_DESK,
  LOGISTICS_DESK,
  MEDIA_DESK,
  PIECE_TRAVEL,
  PROVENANCE_PAGE,
  STAFF,
  type BatchState,
  type ContractResolver,
  type HubExceptionView,
  type HubPieceView,
  type TravelPiece,
} from '@kalakar/contracts';
import type { OpsOutput } from '@kalakar/contracts/ops';
import { isDisplayId } from '@kalakar/ids';
import type { Caller } from '@kalakar/permissions';
import { codeOf } from '@kalakar/staff-bff';
import { batchesOut } from './batches.js';
import { operation, staffCaller, type Route } from './operation.js';
import { shopWords, type Words } from './words.js';

type FloorPiece = OpsOutput<'piece'>;
const iso = (at: Date): string => at.toISOString();
const isoOrNull = (at: Date | null): string | null => at?.toISOString() ?? null;
/** A batch at the hub and not yet settled: what its pieces are expected from. */
const AT_THE_DOOR: readonly BatchState[] = ['arrived', 'reconciling', 'disputed'];

const heldOut = (view: HubPieceView): NonNullable<FloorPiece['held']> => ({
  hub: view.hub,
  bin: view.bin,
  arrivalKind: view.arrivalKind,
  batch: view.batch,
  condition: view.condition,
  conditionNote: view.conditionNote,
  receivedBy: view.receivedBy,
  receivedAt: iso(view.receivedAt),
  attempts: view.attempts.map((attempt) => ({
    ...attempt,
    inspectedAt: iso(attempt.inspectedAt),
    findings: attempt.findings.map((finding) => ({ ...finding })),
  })),
  packed: view.packed === null ? null : { ...view.packed, packedAt: iso(view.packed.packedAt) },
  dispatched:
    view.dispatched === null
      ? null
      : { ...view.dispatched, dispatchedAt: iso(view.dispatched.dispatchedAt) },
  next: view.next,
});

const exceptionOut = (one: HubExceptionView): OpsOutput<'exceptions'>[number] => ({
  ...one,
  dueAt: iso(one.dueAt),
  resolvedAt: isoOrNull(one.resolvedAt),
  raisedAt: iso(one.raisedAt),
});

/** What is said of a piece: its own facts, what the hub did with it, and the shop's words for it. */
function pieceOut(
  piece: TravelPiece,
  held: HubPieceView | null,
  words: Words,
  cluster: (id: string) => string | null,
  expected: FloorPiece['expected'] = null,
): FloorPiece {
  return {
    piece: piece.piece,
    reference: piece.verificationRef,
    title: words.title(piece.piece),
    craft: piece.craft,
    craftName: words.craft(piece.craft),
    artisan: piece.artisan,
    clusterName: cluster(piece.clusterId),
    state: piece.state,
    location: piece.location,
    weightG: piece.weightG,
    held: held === null ? null : heldOut(held),
    expected,
  };
}

/**
 * The floor of the hub (tasks 2.19 to 2.21): every page that starts with a scan. Each call answers
 * with the piece as it stands afterwards, so the screen never works out a state of its own.
 */
export function floorRoutes(contracts: ContractResolver): readonly Route[] {
  const hub = () => contracts.resolve(HUB_DESK);
  const logistics = () => contracts.resolve(LOGISTICS_DESK);
  const pieces = () => contracts.resolve(PIECE_TRAVEL);
  const media = () => contracts.resolve(MEDIA_DESK);

  const names = async () => {
    const clusters = await contracts.resolve(CLUSTER_RHYTHM).clusters();
    const byId = new Map(clusters.map(({ id, name }) => [id, name]));
    return (id: string) => byId.get(id) ?? null;
  };
  const isSynthetic = async (caller: Caller) =>
    (await contracts.resolve(STAFF).consoleSession(caller)).isSynthetic;

  /** One piece as it stands, or null when there is none this account may see. */
  const look = async (caller: Caller, ref: string): Promise<FloorPiece | null> => {
    let held: HubPieceView | null = null;
    try {
      held = await hub().viewPiece(caller, ref);
    } catch (error) {
      const code = codeOf(error);
      if (code === 'HUB.UNKNOWN_PIECE') return null;
      if (code !== 'HUB.NOT_RECEIVED') throw error;
    }
    const [piece] = await pieces().pieces([ref]);
    if (piece === undefined) return null;
    const [words, cluster, expected] = await Promise.all([
      shopWords(contracts, piece.isSynthetic),
      names(),
      held === null ? expectedOn(caller, ref) : null,
    ]);
    return pieceOut(piece, held, words, cluster, expected);
  };

  /** The line of a batch at the door that names this piece. */
  const expectedOn = async (caller: Caller, ref: string): Promise<FloorPiece['expected']> => {
    for (const batch of await logistics().batches(caller, null)) {
      if (!AT_THE_DOOR.includes(batch.state)) continue;
      const { lines } = await logistics().viewBatch(caller, batch.batch);
      const line = lines.find(({ piece }) => piece === ref);
      if (line !== undefined) return { batch: batch.batch, line: line.line };
    }
    return null;
  };

  const after = async (caller: Caller, { piece }: HubPieceView) => {
    const seen = await look(caller, piece);
    if (seen === null) throw new Error('a piece the hub just handled has no record');
    return { body: seen };
  };

  return [
    operation('hubs', async (_input, _request, caller) => ({
      body: [...(await hub().hubs(staffCaller(caller)))],
    })),
    operation('scan', async ({ code }, _request, caller) => {
      const who = staffCaller(caller);
      const typed = code.trim();
      if (isDisplayId('piece', typed)) return { body: await look(who, typed) };
      // A tag's twelve characters, however they were typed: Provenance knows how they read (§04).
      const certificate = await contracts.resolve(PROVENANCE_PAGE).verify(typed);
      return { body: certificate === null ? null : await look(who, certificate.piece) };
    }),
    operation('piece', async ({ piece }, _request, caller) => {
      const seen = await look(staffCaller(caller), piece);
      if (seen === null) throw Object.assign(new Error('unknown'), { code: 'HUB.UNKNOWN_PIECE' });
      return { body: seen };
    }),
    operation('floor', async ({ hub: where }, _request, caller) => {
      const who = staffCaller(caller);
      const held = await hub().floor(who, where);
      const [known, words, cluster] = await Promise.all([
        pieces().pieces(held.map(({ piece }) => piece)),
        isSynthetic(who).then((synthetic) => shopWords(contracts, synthetic)),
        names(),
      ]);
      const byRef = new Map(known.map((piece) => [piece.piece, piece]));
      return {
        body: held.flatMap((one) => {
          const piece = byRef.get(one.piece);
          return piece === undefined ? [] : [pieceOut(piece, one, words, cluster)];
        }),
      };
    }),
    operation('today', async ({ hub: where }, _request, caller) => {
      const who = staffCaller(caller);
      const [held, queue, all] = await Promise.all([
        hub().floor(who, where),
        hub().exceptions(who, where),
        batchesOut(contracts, who, null),
      ]);
      const waiting = (next: HubPieceView['next']) => held.filter((one) => one.next === next);
      const now = Date.now();
      const batches = all.filter(({ state }) =>
        ['dispatched', 'in_transit', ...AT_THE_DOOR].includes(state),
      );
      const inspect = waiting('inspect');
      return {
        body: {
          waiting: {
            intake: batches
              .filter(({ state }) => AT_THE_DOOR.includes(state))
              .reduce((sum, { lineCount, booked }) => sum + Math.max(0, lineCount - booked), 0),
            inspect: inspect.length,
            rework: waiting('rework').length,
            pack: waiting('pack').length,
            dispatch: waiting('dispatch').length,
          },
          oldestInspect: isoOrNull(inspect[0]?.receivedAt ?? null),
          exceptions: {
            open: queue.length,
            overdue: queue.filter(({ dueAt }) => dueAt.getTime() < now).length,
            oldest:
              queue.length === 0
                ? null
                : new Date(
                    Math.min(...queue.map(({ raisedAt }) => raisedAt.getTime())),
                  ).toISOString(),
          },
          batches,
        },
      };
    }),
    operation('receive', async ({ device, ...input }, _request, caller) => {
      const who = staffCaller(caller);
      return after(
        who,
        await hub().receive(who, {
          ...input,
          device: {
            occurredAt: new Date(device.occurredAt),
            clockAt: new Date(device.clockAt),
          },
        }),
      );
    }),
    operation('moveToBin', async (input, _request, caller) => {
      const who = staffCaller(caller);
      return after(who, await hub().moveToBin(who, input));
    }),
    operation('inspect', async (input, _request, caller) => {
      const who = staffCaller(caller);
      return after(who, await hub().inspect(who, input));
    }),
    operation('pack', async (input, _request, caller) => {
      const who = staffCaller(caller);
      return after(who, await hub().pack(who, input));
    }),
    operation('dispatch', async (input, _request, caller) => {
      const who = staffCaller(caller);
      return after(who, await hub().dispatch(who, input));
    }),
    operation('storyCard', async ({ piece }, _request, caller) => {
      const card = await hub().storyCard(staffCaller(caller), piece);
      return {
        response: {
          status: 200,
          body: card.pdf,
          headers: {
            'content-type': 'application/pdf',
            // Never cached: the maker may take their words back (decision 0076).
            'content-disposition': `inline; filename="kalakar-${card.reference}.pdf"`,
            'x-kalakar-missing': card.missing.join(','),
          },
        },
      };
    }),
    operation('checklist', async ({ craft }, _request, caller) => {
      const found = await hub().checklist(staffCaller(caller), craft);
      return {
        body:
          found === null
            ? null
            : {
                ...found,
                since: iso(found.since),
                body: { items: [...found.body.items], findings: [...found.body.findings] },
              },
      };
    }),
    operation('packingSpec', async (_input, _request, caller) => {
      const found = await hub().packingSpec(staffCaller(caller));
      return { body: found === null ? null : { ...found, since: iso(found.since) } };
    }),

    operation('bins', async ({ hub: where }, _request, caller) => ({
      body: [...(await hub().bins(staffCaller(caller), where))],
    })),
    operation('addBin', async (input, _request, caller) => ({
      body: await hub().addBin(staffCaller(caller), input),
    })),
    operation('retireBin', async ({ bin }, _request, caller) => ({
      body: await hub().retireBin(staffCaller(caller), bin),
    })),

    operation('exceptions', async ({ hub: where }, _request, caller) => ({
      body: (await hub().exceptions(staffCaller(caller), where)).map(exceptionOut),
    })),
    operation('raiseException', async ({ dueAt, ...input }, _request, caller) => ({
      body: exceptionOut(
        await hub().raiseException(staffCaller(caller), { ...input, dueAt: new Date(dueAt) }),
      ),
    })),
    operation('progressException', async (input, _request, caller) => ({
      body: exceptionOut(await hub().progressException(staffCaller(caller), input)),
    })),
    operation('resolveException', async (input, _request, caller) => ({
      body: exceptionOut(await hub().resolveException(staffCaller(caller), input)),
    })),

    operation('openUpload', async (input, _request, caller) => ({
      body: await media().openUpload(staffCaller(caller), input),
    })),
    operation('confirmUpload', async ({ uploadId }, _request, caller) => ({
      body: await media().confirmUpload(staffCaller(caller), uploadId),
    })),
    operation('picture', async ({ assetRef }, _request, caller) => ({
      body: await media().viewAsset(staffCaller(caller), assetRef),
    })),
  ];
}
