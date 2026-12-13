import {
  ARRIVAL_CONDITIONS,
  BIN_KINDS,
  BIN_ZONES,
  type BinView,
  type BinZone,
  type BatchState,
  type HubContract,
  type HubView,
} from '@kalakar/contracts';
import { constraintOf, transaction, type Tx } from '@kalakar/db';
import { DamageRecorded, ItemReceived, rfc3339 } from '@kalakar/events';
import { fromDisplayId, isDisplayId, isUuidV7 } from '@kalakar/ids';
import { writeOutbox } from '@kalakar/outbox';
import { HubError } from '../domain/errors.js';
import { FORM, type HubDeps } from './deps.js';
import { desk, fromIntake, hubPieces, raise, text, type IntakeRow, type Reader } from './shared.js';

const CODE = /^[A-Z]{1,3}-[0-9]{2}-[0-9]{2}$/;
const MOST = 500;
const INT_MAX = 2_147_483_647;
/** DM-00 §07: a device time more than 72 hours from the server's is refused, never clamped. */
const SKEW_WINDOW_MS = 72 * 60 * 60 * 1000;
/** A batch at the hub's door, or further along. */
const HERE: readonly BatchState[] = ['arrived', 'reconciling', 'disputed', 'reconciled', 'closed'];

interface BinRow {
  bin_id: string;
  hub_id: string;
  hub_code: string;
  bin_code: string;
  zone: BinZone;
  bin_kind: BinView['kind'];
  capacity: number;
  is_active: boolean;
  holds: number;
}

/** What is on a bin: the pieces received into it, or moved there, that have not left the hub. */
const fromBin = `SELECT b.bin_id, b.hub_id, h.hub_code, b.bin_code, b.zone, b.bin_kind, b.capacity,
  b.is_active, (SELECT count(*)::int FROM app.intake_record i WHERE i.bin_id = b.bin_id
                  AND NOT EXISTS (SELECT 1 FROM app.dispatch_record d WHERE d.piece_id = i.piece_id)
               ) AS holds
  FROM app.bin b JOIN app.hub h ON h.hub_id = b.hub_id`;

const binOut = (row: BinRow): BinView => ({
  bin: row.bin_id,
  hub: row.hub_id,
  code: row.bin_code,
  zone: row.zone,
  kind: row.bin_kind,
  capacity: row.capacity,
  active: row.is_active,
  holds: row.holds,
});

/**
 * The hub's floor (tasks 2.09, 2.10; DM-09 §03): its shelves, and each piece's one intake, which is
 * what "every piece passed through our hands" rests on (D-25).
 */
export function floor(
  deps: HubDeps,
): Pick<
  HubContract,
  | 'hubs'
  | 'bins'
  | 'addBin'
  | 'retireBin'
  | 'receive'
  | 'viewPiece'
  | 'floor'
  | 'bookedFrom'
  | 'moveToBin'
> {
  const { pool, now, may, pieceFor, alone, view, audited, intakeOf } = desk(deps);

  const binById = async (db: Reader, id: string): Promise<BinRow | undefined> => {
    const { rows } = await db.query<BinRow>(`${fromBin} WHERE b.bin_id = $1`, [id]);
    return rows[0];
  };

  /** A bin with room for one more, locked so that two people cannot both take the last place. */
  const roomIn = async (tx: Tx, bin: string, hub: string | null): Promise<BinRow> => {
    if (!isUuidV7(bin)) throw new HubError('HUB.UNKNOWN_BIN');
    await tx.query('SELECT 1 FROM app.bin WHERE bin_id = $1 FOR UPDATE', [bin]);
    const row = await binById(tx, bin);
    if (row === undefined || (hub !== null && row.hub_id !== hub)) {
      throw new HubError('HUB.UNKNOWN_BIN');
    }
    if (!row.is_active) throw new HubError('HUB.BIN_RETIRED');
    if (row.zone === 'supply') throw new HubError('HUB.WRONG_ZONE');
    if (row.holds >= row.capacity) throw new HubError('HUB.BIN_FULL');
    return row;
  };

  /** A damaged, wrong or rejected piece is kept apart, and only such a piece (DM-09 §03). */
  const belongs = (zone: BinZone, apart: boolean) => {
    if ((zone === 'quarantine') !== apart) throw new HubError('HUB.WRONG_ZONE');
  };

  return {
    async hubs(caller) {
      await may(caller, 'hub.view');
      const { rows } = await pool.query<HubView>(
        `SELECT hub_id AS hub, hub_code AS code, display_name AS name, city, pincode,
                is_active AS active FROM app.hub ORDER BY hub_code`,
      );
      return rows;
    },

    async bins(caller, hub) {
      await may(caller, 'hub.view');
      if (!isUuidV7(hub)) return [];
      const { rows } = await pool.query<BinRow>(
        `${fromBin} WHERE b.hub_id = $1 ORDER BY b.bin_code`,
        [hub],
      );
      return rows.map(binOut);
    },

    async addBin(caller, input) {
      const code = input.code.trim().toUpperCase();
      if (
        !isUuidV7(input.bin) ||
        !isUuidV7(input.hub) ||
        !CODE.test(code) ||
        !BIN_ZONES.includes(input.zone) ||
        !BIN_KINDS.includes(input.kind) ||
        !Number.isSafeInteger(input.capacity) ||
        input.capacity < 1 ||
        input.capacity > INT_MAX
      ) {
        throw new HubError('HUB.BAD_ENTRY');
      }
      // A locked cabinet never stands where packing draws from (DM-09 §03).
      if (input.kind === 'cabinet' && input.zone !== 'quarantine' && input.zone !== 'supply') {
        throw new HubError('HUB.CABINET_ZONE');
      }
      const authority = await may(caller, 'hub.bin.manage');
      try {
        await transaction(pool, { isolation: 'READ COMMITTED' }, async (tx) => {
          if ((await binById(tx, input.bin)) !== undefined) return;
          await tx.query(
            `INSERT INTO app.bin (bin_id, hub_id, bin_code, zone, bin_kind, capacity)
             VALUES ($1, $2, $3, $4, $5, $6)`,
            [input.bin, input.hub, code, input.zone, input.kind, input.capacity],
          );
          await audited(tx, authority, ['hub_bin', input.bin], 'added', {
            kind: 'create',
            after: { bin_code: code, zone: input.zone, capacity: input.capacity.toString() },
          });
        });
      } catch (error) {
        const refusal = constraintOf(error);
        if (refusal === 'bin_code_uq') throw new HubError('HUB.BIN_CODE_TAKEN');
        if (refusal === 'bin_hub_fk') throw new HubError('HUB.UNKNOWN_HUB');
        throw error;
      }
      const saved = await binById(pool, input.bin);
      if (
        saved?.hub_id !== input.hub ||
        saved.bin_code !== code ||
        saved.zone !== input.zone ||
        saved.bin_kind !== input.kind ||
        saved.capacity !== input.capacity
      ) {
        throw new HubError('HUB.CONFLICT');
      }
      return binOut(saved);
    },

    async retireBin(caller, bin) {
      const authority = await may(caller, 'hub.bin.manage');
      if (!isUuidV7(bin)) throw new HubError('HUB.UNKNOWN_BIN');
      await transaction(pool, { isolation: 'READ COMMITTED' }, async (tx) => {
        await tx.query('SELECT 1 FROM app.bin WHERE bin_id = $1 FOR UPDATE', [bin]);
        const row = await binById(tx, bin);
        if (row === undefined) throw new HubError('HUB.UNKNOWN_BIN');
        if (!row.is_active) return;
        if (row.holds > 0) throw new HubError('HUB.BIN_NOT_EMPTY');
        await tx.query('UPDATE app.bin SET is_active = false WHERE bin_id = $1', [bin]);
        await audited(tx, authority, ['hub_bin', bin], 'retired', {
          kind: 'update',
          before: { active: 'true' },
          after: { active: 'false' },
        });
      });
      const saved = await binById(pool, bin);
      if (saved === undefined) throw new HubError('HUB.UNKNOWN_BIN');
      return binOut(saved);
    },

    async receive(caller, input) {
      const { arrival, device } = input;
      const note = input.conditionNote === null ? null : text(input.conditionNote, 1000);
      if (
        !isUuidV7(input.intake) ||
        !isUuidV7(input.hub) ||
        !ARRIVAL_CONDITIONS.includes(input.condition) ||
        typeof input.tagged !== 'boolean' ||
        // Anything but a sound piece says what was seen, on the row a dispute will read.
        (input.condition !== 'sound' && note === null) ||
        Number.isNaN(device.occurredAt.getTime()) ||
        Number.isNaN(device.clockAt.getTime())
      ) {
        throw new HubError('HUB.BAD_ENTRY');
      }
      const { pieceId, authority } = await pieceFor(caller, input.piece, 'hub.intake');
      if (arrival.kind === 'cluster_batch') {
        const line = isUuidV7(arrival.line)
          ? await deps.manifest().line(arrival.batch, arrival.line)
          : null;
        if (line === null) throw new HubError('HUB.UNKNOWN_LINE');
        if (line.piece !== input.piece) throw new HubError('HUB.NOT_THAT_PIECE');
        if (!HERE.includes(line.batchState)) throw new HubError('HUB.BATCH_NOT_HERE');
      }
      const server = now();
      const offsetMs = device.clockAt.getTime() - server.getTime();
      const receivedAt = new Date(device.occurredAt.getTime() - offsetMs);
      if (
        [receivedAt, device.occurredAt].some(
          (at) => Math.abs(at.getTime() - server.getTime()) > SKEW_WINDOW_MS,
        )
      ) {
        // Refused, and put on the queue: a tablet three days out is a tablet to look at (§03).
        await transaction(pool, { isolation: 'READ COMMITTED' }, (tx) =>
          raise(tx, authority, {
            hub: input.hub,
            kind: 'clock_skew',
            subjectKind: 'piece',
            subject: input.piece,
            detail: 'The tablet that received this piece is more than 72 hours out.',
            owner: caller.actor,
            at: server,
          }),
        );
        throw new HubError('HUB.SKEW_EXCEEDED');
      }
      const batch = arrival.kind === 'cluster_batch' ? arrival.batch : null;
      const line = arrival.kind === 'cluster_batch' ? arrival.line : null;
      await transaction(pool, { isolation: 'READ COMMITTED' }, async (tx) => {
        await alone(tx, pieceId);
        const { rows } = await tx.query<{ id: string }>(
          'SELECT intake_record_id AS id FROM app.intake_record WHERE piece_id = $1',
          [pieceId],
        );
        const [earlier] = rows;
        if (earlier !== undefined) {
          if (earlier.id === input.intake) return;
          throw new HubError('HUB.RECEIVED_ALREADY');
        }
        const bin = await roomIn(tx, input.bin, input.hub);
        belongs(bin.zone, input.condition !== 'sound');
        await tx.query(
          `INSERT INTO app.intake_record (intake_record_id, hub_id, piece_id, piece_ref, batch_id,
             batch_ref, manifest_line_id, arrival_kind, bin_id, condition_on_arrival,
             condition_note, tag_applied, received_by, received_at, client_occurred_at,
             clock_offset_ms, observation_confidence, recorded_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16,
                   'reported', $17)`,
          [
            input.intake,
            input.hub,
            pieceId,
            input.piece,
            batch === null ? null : fromDisplayId('batch', batch),
            batch,
            line,
            arrival.kind,
            input.bin,
            input.condition,
            note,
            input.tagged,
            caller.actor,
            receivedAt,
            device.occurredAt,
            offsetMs,
            server,
          ],
        );
        await writeOutbox(
          tx,
          FORM,
          ItemReceived.topic,
          ItemReceived.create({
            aggregateId: input.piece,
            context: authority.context,
            occurredAt: receivedAt,
            clientOccurredAt: device.occurredAt,
            payload: {
              piece_ref: input.piece,
              hub_ref: input.hub,
              hub_code: bin.hub_code,
              bin_code: bin.bin_code,
              arrival_kind: arrival.kind,
              condition: input.condition,
              batch_ref: batch,
              line_ref: line,
              received_at: rfc3339(receivedAt),
              clock_offset_ms: offsetMs,
            },
          }),
        );
        await audited(tx, authority, ['hub_item', input.piece], 'received', {
          kind: 'create',
          after: {
            hub_id: input.hub,
            bin_code: bin.bin_code,
            arrival_kind: arrival.kind,
            condition: input.condition,
          },
        });
        if (input.condition === 'damaged') {
          await writeOutbox(
            tx,
            FORM,
            DamageRecorded.topic,
            DamageRecorded.create({
              aggregateId: input.piece,
              context: authority.context,
              payload: {
                piece_ref: input.piece,
                hub_ref: input.hub,
                noticed_at: rfc3339(receivedAt),
                batch_ref: batch,
                line_ref: line,
                photo_ref: null,
              },
            }),
          );
        }
        if (note !== null && input.condition !== 'sound') {
          await raise(tx, authority, {
            hub: input.hub,
            kind: input.condition === 'damaged' ? 'damage_on_arrival' : 'intake_mismatch',
            subjectKind: 'piece',
            subject: input.piece,
            detail: note,
            owner: caller.actor,
            at: server,
          });
        }
      });
      return view(pieceId);
    },

    async viewPiece(caller, piece) {
      const { pieceId } = await pieceFor(caller, piece, 'hub.view');
      return view(pieceId);
    },

    async floor(caller, hub) {
      await may(caller, 'hub.view');
      if (!isUuidV7(hub)) return [];
      const { rows } = await pool.query<IntakeRow>(
        `${fromIntake} WHERE i.hub_id = $1
            AND NOT EXISTS (SELECT 1 FROM app.dispatch_record d WHERE d.piece_id = i.piece_id)
          ORDER BY i.received_at, i.piece_id LIMIT ${String(MOST)}`,
        [hub],
      );
      return hubPieces(pool, rows);
    },

    async bookedFrom(caller, batches) {
      await may(caller, 'hub.view');
      const ids = [...new Set(batches)]
        .filter((batch) => isDisplayId('batch', batch))
        .map((batch) => fromDisplayId('batch', batch));
      if (ids.length === 0) return [];
      const { rows } = await pool.query<{ batch: string; piece: string }>(
        `SELECT batch_ref AS batch, piece_ref AS piece FROM app.intake_record
          WHERE batch_id = ANY($1::uuid[]) ORDER BY batch_ref, received_at`,
        [ids],
      );
      return rows;
    },

    async moveToBin(caller, { piece, bin }) {
      const { pieceId, authority } = await pieceFor(caller, piece, 'hub.intake');
      await transaction(pool, { isolation: 'READ COMMITTED' }, async (tx) => {
        await alone(tx, pieceId);
        const intake = await intakeOf(tx, pieceId);
        const [held] = intake === undefined ? [] : await hubPieces(tx, [intake]);
        if (intake === undefined || held === undefined) throw new HubError('HUB.NOT_RECEIVED');
        if (held.dispatched !== null) throw new HubError('HUB.GONE');
        if (intake.bin_id === bin) return;
        const target = await roomIn(tx, bin, intake.hub_id);
        const last = held.attempts.at(-1)?.verdict;
        // Kept apart until somebody inspects it and finds it good; a rejected piece, for good.
        belongs(
          target.zone,
          last === 'failed_major' || (last === undefined && held.condition !== 'sound'),
        );
        await tx.query('UPDATE app.intake_record SET bin_id = $2 WHERE piece_id = $1', [
          pieceId,
          bin,
        ]);
        await audited(tx, authority, ['hub_item', piece], 'moved', {
          kind: 'update',
          before: { bin_code: intake.bin_code },
          after: { bin_code: target.bin_code },
        });
      });
      return view(pieceId);
    },
  };
}
