import { writeAudit } from '@kalakar/audit';
import {
  CONDITION_NOTE_TYPES,
  CONDITION_REASON_CODES,
  CONDITION_SEVERITIES,
  NOT_READY_REASON_CODES,
  RETIREMENT_REASON_CODES,
  SYNTHETIC_CONDITION_CODES,
  SYNTHETIC_NOT_READY_CODES,
  SYNTHETIC_RETIREMENT_CODES,
  type ConditionNoteView,
  type EvidenceCodes,
  type PieceContract,
  type ReadyReportView,
} from '@kalakar/contracts';
import { transaction, type Tx } from '@kalakar/db';
import { PieceReadyReported } from '@kalakar/events';
import { fromDisplayId, isDisplayId, isUuidV7, toDisplayId, type Id } from '@kalakar/ids';
import { writeOutbox } from '@kalakar/outbox';
import { authorise, type Authority, type Caller, type Permission } from '@kalakar/permissions';
import { PieceError } from '../domain/errors.js';
import { FORM, SERVICE, type PieceDeps } from './deps.js';
import { readPiece, type PieceRow } from './view.js';

const CODE = /^[A-Z]+\.[A-Z_]+$/;
/** DM-00 §07: a device time more than 72 hours from the server's is refused, never clamped. */
const SKEW_WINDOW_MS = 72 * 60 * 60 * 1000;
/** A picture that no longer counts as evidence. */
const NOT_EVIDENCE = ['rejected', 'withdrawn', 'erased'];

export function codesFor(authority: Authority): EvidenceCodes {
  const synthetic = authority.context.isSynthetic;
  return {
    condition: [...CONDITION_REASON_CODES, ...(synthetic ? SYNTHETIC_CONDITION_CODES : [])],
    notReady: [...NOT_READY_REASON_CODES, ...(synthetic ? SYNTHETIC_NOT_READY_CODES : [])],
    retirement: [...RETIREMENT_REASON_CODES, ...(synthetic ? SYNTHETIC_RETIREMENT_CODES : [])],
    synthetic,
  };
}

interface ReportRow {
  piece_ready_report_id: string;
  piece_id: string;
  report_seq: number;
  is_confirmed: boolean;
  reason_code: string | null;
  actor: string;
  on_behalf_of: string | null;
  observation_confidence: 'reported' | 'confirmed';
  occurred_at: Date;
  client_occurred_at: Date | null;
  clock_offset_ms: string | null;
}

interface NoteRow {
  condition_note_id: string;
  piece_id: string;
  note_seq: number;
  note_type: ConditionNoteView['type'];
  severity: ConditionNoteView['severity'];
  reason_code: string;
  asset_ref: string | null;
  supersedes_note_id: string | null;
  superseded: boolean;
  recorded_by: string;
  occurred_at: Date;
}

const reportColumns = `piece_ready_report_id, piece_id, report_seq, is_confirmed, reason_code, actor,
  on_behalf_of, observation_confidence, occurred_at, client_occurred_at, clock_offset_ms`;
const noteColumns = `n.condition_note_id, n.piece_id, n.note_seq, n.note_type, n.severity,
  n.reason_code, n.asset_ref, n.supersedes_note_id, n.recorded_by, n.occurred_at,
  EXISTS (SELECT 1 FROM app.piece_condition_note later
           WHERE later.piece_id = n.piece_id
             AND later.supersedes_note_id = n.condition_note_id) AS superseded`;

function reportOut(row: ReportRow): ReadyReportView {
  return {
    reportId: row.piece_ready_report_id,
    seq: row.report_seq,
    ready: row.is_confirmed,
    reasonCode: row.reason_code,
    actor: row.actor,
    onBehalfOf: row.on_behalf_of,
    confidence: row.observation_confidence,
    occurredAt: row.occurred_at,
    deviceOccurredAt: row.client_occurred_at,
    clockOffsetMs: row.clock_offset_ms === null ? null : Number(row.clock_offset_ms),
  };
}

function noteOut(row: NoteRow): ConditionNoteView {
  return {
    noteId: row.condition_note_id,
    seq: row.note_seq,
    type: row.note_type,
    severity: row.severity,
    reasonCode: row.reason_code,
    asset: row.asset_ref === null ? null : toDisplayId('asset', row.asset_ref as Id<'asset'>),
    supersedes: row.supersedes_note_id,
    superseded: row.superseded,
    recordedBy: row.recorded_by,
    occurredAt: row.occurred_at,
  };
}

/**
 * Evidence about the object (task 1.38, DM-06 §08): a maker's report that a piece in the village is
 * ready, and the condition notes recorded about it. Both are append-only: a note is corrected by a
 * new note that cites it, never edited. Every code is structured; none is written yet, so only test
 * accounts may use the labelled synthetic ones (decision 0058).
 */
export function evidence(
  deps: PieceDeps,
): Pick<
  PieceContract,
  | 'reportReady'
  | 'listReadyReports'
  | 'recordConditionNote'
  | 'listConditionNotes'
  | 'evidenceCodes'
> {
  const { pool } = deps;
  const now = deps.now ?? (() => new Date());

  const pieceFor = async (
    caller: Caller,
    piece: string,
    permission: Permission,
    withCraft: boolean,
  ): Promise<{ row: PieceRow; authority: Authority }> => {
    if (!isDisplayId('piece', piece)) throw new PieceError('PIECE.UNKNOWN');
    const row = await readPiece(pool, fromDisplayId('piece', piece));
    if (row === undefined) throw new PieceError('PIECE.UNKNOWN');
    const authority = await authorise(deps.access(), {
      caller,
      permission,
      scope: withCraft
        ? { cluster: row.cluster_id, craft: row.craft_id }
        : { cluster: row.cluster_id },
    });
    if (row.is_synthetic !== authority.context.isSynthetic) throw new PieceError('PIECE.UNKNOWN');
    return { row, authority };
  };

  const reportById = async (db: Pick<Tx, 'query'>, id: string) => {
    const { rows } = await db.query<ReportRow>(
      `SELECT ${reportColumns} FROM app.piece_ready_report WHERE piece_ready_report_id = $1`,
      [id],
    );
    return rows[0];
  };

  const noteById = async (db: Pick<Tx, 'query'>, id: string) => {
    const { rows } = await db.query<NoteRow>(
      `SELECT ${noteColumns} FROM app.piece_condition_note n WHERE n.condition_note_id = $1`,
      [id],
    );
    return rows[0];
  };

  /** The photograph a note cites must be a condition picture of this piece, still evidence. */
  const checkPhoto = async (caller: Caller, asset: string, pieceId: string) => {
    let media;
    try {
      media = deps.media();
    } catch {
      throw new PieceError('PIECE.PICTURES_OFF');
    }
    const picture = await media.viewAsset(caller, asset);
    if (
      picture.usage !== 'condition_note' ||
      picture.subjectId !== pieceId ||
      NOT_EVIDENCE.includes(picture.state)
    ) {
      throw new PieceError('PIECE.PHOTO_NOT_OF_PIECE');
    }
  };

  return {
    async reportReady(caller, input) {
      const { device } = input;
      if (
        !isUuidV7(input.reportId) ||
        typeof input.ready !== 'boolean' ||
        input.ready !== (input.reasonCode === null) ||
        (input.reasonCode !== null && !CODE.test(input.reasonCode)) ||
        (device !== null &&
          (Number.isNaN(device.occurredAt.getTime()) || Number.isNaN(device.clockAt.getTime())))
      ) {
        throw new PieceError('PIECE.BAD_REPORT');
      }
      const { row, authority } = await pieceFor(
        caller,
        input.piece,
        'artisan.availability.confirm_on_behalf',
        false,
      );
      if (input.reasonCode !== null && !codesFor(authority).notReady.includes(input.reasonCode)) {
        throw new PieceError('PIECE.EVIDENCE_CODE_UNKNOWN');
      }
      const same = (earlier: ReportRow) =>
        earlier.piece_id === row.piece_id &&
        earlier.is_confirmed === input.ready &&
        earlier.reason_code === input.reasonCode &&
        earlier.actor === caller.actor;
      const earlier = await reportById(pool, input.reportId);
      if (earlier !== undefined) {
        if (!same(earlier)) throw new PieceError('PIECE.CONFLICT');
        return reportOut(earlier);
      }
      // DM-06 §08: a maker reports a piece in the village, made to stock there or to order.
      if (row.stock_posture === 'hub_held') throw new PieceError('PIECE.NOT_VILLAGE_STOCK');
      if (row.location !== 'with_artisan') throw new PieceError('PIECE.NOT_WITH_ARTISAN');
      const server = now();
      // A phone's time is kept as it said it, and its clock measured against the server's at the
      // moment it was sent; the fact's time is the phone's corrected by that offset (DM-00 §07).
      const offsetMs = device === null ? null : device.clockAt.getTime() - server.getTime();
      const occurredAt =
        device === null || offsetMs === null
          ? server
          : new Date(device.occurredAt.getTime() - offsetMs);
      // The phone's own claim must be in the window too: the event carries it (DM-00 §07).
      const claimed = device?.occurredAt ?? server;
      if (
        Math.abs(occurredAt.getTime() - server.getTime()) > SKEW_WINDOW_MS ||
        Math.abs(claimed.getTime() - server.getTime()) > SKEW_WINDOW_MS
      ) {
        throw new PieceError('PIECE.SKEW_EXCEEDED');
      }
      await transaction(pool, { isolation: 'READ COMMITTED' }, async (tx) => {
        await tx.query('SELECT 1 FROM app.piece WHERE piece_id = $1 FOR UPDATE', [row.piece_id]);
        if ((await reportById(tx, input.reportId)) !== undefined) return;
        const { rows } = await tx.query<{ seq: number }>(
          `INSERT INTO app.piece_ready_report
             (piece_ready_report_id, piece_id, report_seq, is_confirmed, reason_code, cluster_id,
              actor, on_behalf_of, observation_confidence, occurred_at, client_occurred_at,
              clock_offset_ms)
           SELECT $1, $2, COALESCE(max(report_seq), 0) + 1, $3, $4, $5, $6, $7, $8, $9, $10, $11
             FROM app.piece_ready_report WHERE piece_id = $2
           RETURNING report_seq AS seq`,
          [
            input.reportId,
            row.piece_id,
            input.ready,
            input.reasonCode,
            row.cluster_id,
            caller.actor,
            toDisplayId('artisan', row.artisan_id as Id<'artisan'>),
            device === null ? 'confirmed' : 'reported',
            occurredAt,
            device?.occurredAt ?? null,
            offsetMs,
          ],
        );
        const maker = toDisplayId('artisan', row.artisan_id as Id<'artisan'>);
        await writeOutbox(
          tx,
          FORM,
          PieceReadyReported.topic,
          PieceReadyReported.create({
            aggregateId: row.display_id,
            context: { ...authority.context, onBehalfOf: maker },
            occurredAt,
            ...(device === null ? {} : { clientOccurredAt: device.occurredAt }),
            payload: {
              piece_ref: row.display_id,
              artisan_ref: maker,
              cluster_ref: row.cluster_id,
              report_seq: rows[0]?.seq ?? 0,
              ready: input.ready,
              reason_code: input.reasonCode,
              clock_offset_ms: offsetMs,
            },
          }),
        );
        // The sixty-day sweep reads the latest readiness; a late, older report never moves it back.
        if (input.ready) {
          await tx.query(
            `UPDATE app.piece SET last_ready_reported_at =
               GREATEST(COALESCE(last_ready_reported_at, $2), $2) WHERE piece_id = $1`,
            [row.piece_id, occurredAt],
          );
        }
        await writeAudit(tx, FORM, {
          ...authority,
          serviceId: SERVICE,
          entityType: 'piece',
          entityId: row.display_id,
          action: 'ready_reported',
          change: {
            kind: 'create',
            after: {
              report_seq: String(rows[0]?.seq ?? ''),
              ready: String(input.ready),
              reason_code: input.reasonCode,
            },
          },
        });
      });
      const saved = await reportById(pool, input.reportId);
      if (saved === undefined) throw new PieceError('PIECE.NOT_SAVED');
      if (!same(saved)) throw new PieceError('PIECE.CONFLICT');
      return reportOut(saved);
    },

    async listReadyReports(caller, piece) {
      const { row } = await pieceFor(caller, piece, 'piece.view', false);
      const { rows } = await pool.query<ReportRow>(
        `SELECT ${reportColumns} FROM app.piece_ready_report WHERE piece_id = $1 ORDER BY report_seq`,
        [row.piece_id],
      );
      return rows.map(reportOut);
    },

    async recordConditionNote(caller, input) {
      if (
        !isUuidV7(input.noteId) ||
        !CONDITION_NOTE_TYPES.includes(input.type) ||
        !CONDITION_SEVERITIES.includes(input.severity) ||
        !CODE.test(input.reasonCode) ||
        (input.asset !== null && !isDisplayId('asset', input.asset)) ||
        (input.supersedes !== null && !isUuidV7(input.supersedes))
      ) {
        throw new PieceError('PIECE.BAD_NOTE');
      }
      // Natural variation is what the platform sells, never a defect; damage needs a photograph.
      if (input.type === 'natural_variation' && input.severity !== 'none') {
        throw new PieceError('PIECE.VARIATION_IS_NOT_A_DEFECT');
      }
      if (input.type === 'damage' && input.asset === null) {
        throw new PieceError('PIECE.DAMAGE_NEEDS_PHOTO');
      }
      const { row, authority } = await pieceFor(caller, input.piece, 'piece.edit', true);
      if (!codesFor(authority).condition.includes(input.reasonCode)) {
        throw new PieceError('PIECE.EVIDENCE_CODE_UNKNOWN');
      }
      const assetId = input.asset === null ? null : fromDisplayId('asset', input.asset);
      const same = (earlier: NoteRow) =>
        earlier.piece_id === row.piece_id &&
        earlier.note_type === input.type &&
        earlier.severity === input.severity &&
        earlier.reason_code === input.reasonCode &&
        earlier.asset_ref === assetId &&
        earlier.supersedes_note_id === input.supersedes &&
        earlier.recorded_by === caller.actor;
      const earlier = await noteById(pool, input.noteId);
      if (earlier !== undefined) {
        if (!same(earlier)) throw new PieceError('PIECE.CONFLICT');
        return noteOut(earlier);
      }
      if (input.asset !== null) await checkPhoto(caller, input.asset, row.piece_id);
      await transaction(pool, { isolation: 'READ COMMITTED' }, async (tx) => {
        await tx.query('SELECT 1 FROM app.piece WHERE piece_id = $1 FOR UPDATE', [row.piece_id]);
        if ((await noteById(tx, input.noteId)) !== undefined) return;
        if (input.supersedes !== null) {
          const corrected = await noteById(tx, input.supersedes);
          if (corrected?.piece_id !== row.piece_id) throw new PieceError('PIECE.UNKNOWN_NOTE');
          // One correction per note, so the chain never forks.
          if (corrected.superseded) throw new PieceError('PIECE.NOTE_SUPERSEDED');
        }
        const { rows } = await tx.query<{ seq: number }>(
          `INSERT INTO app.piece_condition_note
             (condition_note_id, piece_id, note_seq, note_type, severity, reason_code, asset_ref,
              supersedes_note_id, recorded_by, occurred_at)
           SELECT $1, $2, COALESCE(max(note_seq), 0) + 1, $3, $4, $5, $6, $7, $8, $9
             FROM app.piece_condition_note WHERE piece_id = $2
           RETURNING note_seq AS seq`,
          [
            input.noteId,
            row.piece_id,
            input.type,
            input.severity,
            input.reasonCode,
            assetId,
            input.supersedes,
            caller.actor,
            now(),
          ],
        );
        await writeAudit(tx, FORM, {
          ...authority,
          serviceId: SERVICE,
          entityType: 'piece',
          entityId: row.display_id,
          action: 'condition_noted',
          change: {
            kind: 'create',
            after: {
              note_seq: String(rows[0]?.seq ?? ''),
              note_type: input.type,
              severity: input.severity,
              reason_code: input.reasonCode,
            },
          },
        });
      });
      const saved = await noteById(pool, input.noteId);
      if (saved === undefined) throw new PieceError('PIECE.NOT_SAVED');
      if (!same(saved)) throw new PieceError('PIECE.CONFLICT');
      return noteOut(saved);
    },

    async listConditionNotes(caller, piece) {
      const { row } = await pieceFor(caller, piece, 'piece.view', false);
      const { rows } = await pool.query<NoteRow>(
        `SELECT ${noteColumns} FROM app.piece_condition_note n
          WHERE n.piece_id = $1 ORDER BY n.note_seq`,
        [row.piece_id],
      );
      return rows.map(noteOut);
    },

    async evidenceCodes(caller) {
      return codesFor(await authorise(deps.access(), { caller, permission: 'piece.view' }));
    },
  };
}
