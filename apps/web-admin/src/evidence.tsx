import type { AdminInput, AdminOutput } from '@kalakar/contracts/admin';
import { Button, Field, Notice, Select } from '@kalakar/ui';
import { useCallback, useState } from 'react';
import { call } from './api.js';
import { useForm, value } from './forms.js';
import { uuidV7 } from './ids.js';
import { formatDateTime, labelOf, PanelResult, usePanel } from './panel.js';

// Evidence about a piece (checklist 1.38, DM-06 §08): a maker's ready reports, and the condition
// notes recorded about it. Nothing is edited: a note is corrected by a new note that cites it. No
// code is written yet (decision 0058), so only test accounts see the labelled synthetic ones.
type Piece = AdminOutput<'pieces'>[number];
type NoteInput = AdminInput<'recordConditionNote'>;

const NOTE_TYPES: readonly (readonly [NoteInput['type'], string])[] = [
  ['intake', 'At intake'],
  ['natural_variation', 'Natural variation'],
  ['damage', 'Damage (needs its photograph)'],
  ['repair', 'Repair'],
  ['return_inspection', 'Return inspection'],
];
const SEVERITIES: readonly NoteInput['severity'][] = ['none', 'cosmetic', 'minor', 'major'];
const ASSET_PATTERN = 'asset_[0-7][0-9A-HJKMNP-TV-Z]{25}';

function codeLabel(code: string, synthetic: boolean): string {
  return synthetic ? `${code} (synthetic, for testing)` : code;
}

export function PieceEvidence({
  piece,
  mayNote,
  mayReport,
  mayRetire,
  stepUp,
  onChanged,
}: {
  readonly piece: Piece;
  readonly mayNote: boolean;
  readonly mayReport: boolean;
  readonly mayRetire: boolean;
  readonly stepUp: () => void;
  readonly onChanged: () => void;
}) {
  const [revision, setRevision] = useState(0);
  const changed = () => {
    setRevision((current) => current + 1);
  };
  const loadCodes = useCallback(() => call('evidenceCodes', null), []);
  const codes = usePanel(loadCodes);
  const loadReports = useCallback(
    () => call('readyReports', { piece: piece.piece }),
    [piece.piece, revision],
  );
  const reports = usePanel(loadReports);
  const loadNotes = useCallback(
    () => call('conditionNotes', { piece: piece.piece }),
    [piece.piece, revision],
  );
  const notes = usePanel(loadNotes);
  const village = piece.stockPosture !== 'hub_held' && piece.location === 'with_artisan';
  return (
    <section
      className="mt-4 grid gap-4 border-t border-[#dce1d8] pt-4"
      aria-label={`Evidence about ${piece.piece}`}
    >
      <h3 className="font-semibold">
        Reports and notes · <span className="font-mono text-xs">{piece.piece}</span>
      </h3>
      <PanelResult
        data={codes.result}
        retry={codes.reload}
        render={(known) => (
          <div className="grid gap-4">
            <Lifecycle
              piece={piece}
              codes={known}
              mayEdit={mayNote}
              mayRetire={mayRetire}
              stepUp={stepUp}
              onChanged={onChanged}
            />
            {mayReport && village && (
              <ReadyForm piece={piece.piece} codes={known} stepUp={stepUp} onSaved={changed} />
            )}
            <PanelResult
              data={reports.result}
              retry={reports.reload}
              render={(list) =>
                list.length === 0 ? (
                  <Notice>No ready report yet.</Notice>
                ) : (
                  <ul className="grid gap-1 text-sm" aria-label="Ready reports">
                    {list.map((report) => (
                      <li key={report.reportId}>
                        {report.seq}.{' '}
                        {report.ready ? 'Ready' : `Not ready (${report.reasonCode ?? ''})`} ·{' '}
                        {formatDateTime(report.occurredAt)} · {report.confidence}
                      </li>
                    ))}
                  </ul>
                )
              }
            />
            <PanelResult
              data={notes.result}
              retry={notes.reload}
              render={(list) => (
                <div className="grid gap-3">
                  {list.length === 0 ? (
                    <Notice>No condition note yet.</Notice>
                  ) : (
                    <ul className="grid gap-1 text-sm" aria-label="Condition notes">
                      {list.map((note) => (
                        <li key={note.noteId}>
                          {note.seq}. {labelOf(note.type)} · {note.severity} · {note.reasonCode}
                          {note.asset !== null && ` · ${note.asset}`}
                          {note.superseded && ' · corrected by a later note'}
                        </li>
                      ))}
                    </ul>
                  )}
                  {mayNote && (
                    <NoteForm
                      piece={piece.piece}
                      codes={known}
                      correctable={list.filter((note) => !note.superseded)}
                      stepUp={stepUp}
                      onSaved={changed}
                    />
                  )}
                </div>
              )}
            />
          </div>
        )}
      />
    </section>
  );
}

function ReadyForm({
  piece,
  codes,
  stepUp,
  onSaved,
}: {
  readonly piece: string;
  readonly codes: AdminOutput<'evidenceCodes'>;
  readonly stepUp: () => void;
  readonly onSaved: () => void;
}) {
  const [reportId, setReportId] = useState(uuidV7);
  const [ready, setReady] = useState(true);
  const report = useForm(async (data) => {
    await call('reportReady', {
      piece,
      reportId,
      ready,
      reasonCode: ready ? null : value(data, 'reason'),
      device: null,
    });
    setReportId(uuidV7());
    onSaved();
  }, stepUp);
  return (
    <form
      onSubmit={report.submit}
      className="grid max-w-xl gap-2"
      aria-label={`Report ${piece} ready`}
    >
      {report.feedback !== undefined && <Notice error>{report.feedback}</Notice>}
      <Select
        label="The maker says the piece is"
        value={ready ? 'ready' : 'not_ready'}
        onChange={(event) => {
          setReady(event.target.value === 'ready');
        }}
      >
        <option value="ready">Ready</option>
        <option value="not_ready">Not ready</option>
      </Select>
      {!ready &&
        (codes.notReady.length === 0 ? (
          <Notice>No not-ready reason has been written yet.</Notice>
        ) : (
          <Select name="reason" label="Why not" required>
            {codes.notReady.map((code) => (
              <option key={code} value={code}>
                {codeLabel(code, codes.synthetic)}
              </option>
            ))}
          </Select>
        ))}
      {(ready || codes.notReady.length > 0) && (
        <div>
          <Button type="submit" disabled={report.busy}>
            Record the report
          </Button>
        </div>
      )}
    </form>
  );
}

function NoteForm({
  piece,
  codes,
  correctable,
  stepUp,
  onSaved,
}: {
  readonly piece: string;
  readonly codes: AdminOutput<'evidenceCodes'>;
  readonly correctable: readonly AdminOutput<'conditionNotes'>[number][];
  readonly stepUp: () => void;
  readonly onSaved: () => void;
}) {
  const [noteId, setNoteId] = useState(uuidV7);
  const record = useForm(async (data) => {
    const asset = value(data, 'asset').trim();
    const supersedes = value(data, 'supersedes');
    await call('recordConditionNote', {
      piece,
      noteId,
      type: value(data, 'type') as NoteInput['type'],
      severity: value(data, 'severity') as NoteInput['severity'],
      reasonCode: value(data, 'reason'),
      asset: asset === '' ? null : asset,
      supersedes: supersedes === '' ? null : supersedes,
    });
    setNoteId(uuidV7());
    onSaved();
  }, stepUp);
  if (codes.condition.length === 0) {
    return (
      <Notice>
        No condition code has been written yet, so no note can be recorded. Operations writes them
        with the QC checklists.
      </Notice>
    );
  }
  return (
    <form
      key={noteId}
      onSubmit={record.submit}
      className="grid max-w-xl gap-2"
      aria-label={`Record a condition note on ${piece}`}
    >
      {record.feedback !== undefined && <Notice error>{record.feedback}</Notice>}
      <Select name="type" label="Kind of note" required>
        {NOTE_TYPES.map(([type, label]) => (
          <option key={type} value={type}>
            {label}
          </option>
        ))}
      </Select>
      <Select name="severity" label="How serious" required>
        {SEVERITIES.map((severity) => (
          <option key={severity} value={severity}>
            {severity}
          </option>
        ))}
      </Select>
      <Select name="reason" label="Code" required>
        {codes.condition.map((code) => (
          <option key={code} value={code}>
            {codeLabel(code, codes.synthetic)}
          </option>
        ))}
      </Select>
      <Field name="asset" label="Photograph" pattern={ASSET_PATTERN} hint="asset_…, for damage" />
      {correctable.length > 0 && (
        <Select name="supersedes" label="Corrects" defaultValue="">
          <option value="">Nothing: a new note</option>
          {correctable.map((note) => (
            <option key={note.noteId} value={note.noteId}>
              Note {note.seq}: {labelOf(note.type)}
            </option>
          ))}
        </Select>
      )}
      <div>
        <Button type="submit" disabled={record.busy}>
          Record the note
        </Button>
      </div>
    </form>
  );
}

/** The transitions the piece makes itself (1.39): documentation complete, and withdrawal. */
function Lifecycle({
  piece,
  codes,
  mayEdit,
  mayRetire,
  stepUp,
  onChanged,
}: {
  readonly piece: Piece;
  readonly codes: AdminOutput<'evidenceCodes'>;
  readonly mayEdit: boolean;
  readonly mayRetire: boolean;
  readonly stepUp: () => void;
  readonly onChanged: () => void;
}) {
  const document = useForm(async () => {
    await call('completeDocumentation', { piece: piece.piece });
    onChanged();
  }, stepUp);
  const retire = useForm(async (data) => {
    await call('retirePiece', { piece: piece.piece, reasonCode: value(data, 'reason') });
    onChanged();
  }, stepUp);
  const price = useForm(async (data) => {
    const rupees = value(data, 'rupees').trim();
    if (!/^[1-9][0-9]{0,11}$/.test(rupees)) throw new Error('A price is in whole rupees.');
    await call('setPrice', { piece: piece.piece, priceMinor: `${rupees}00` });
    onChanged();
  }, stepUp);
  const payout = useForm(async () => {
    await call('agreePayout', { piece: piece.piece });
    onChanged();
  }, stepUp);
  const feedback = document.feedback ?? retire.feedback ?? price.feedback ?? payout.feedback;
  const withdrawable = ['draft', 'documented', 'listed', 'returned', 'rejected'].includes(
    piece.state,
  );
  return (
    <div className="grid gap-2">
      <p className="text-sm">
        State: {labelOf(piece.state)}
        {piece.shopPriceMinor !== null &&
          ` · price ₹${(BigInt(piece.shopPriceMinor) / 100n).toString()} under ${piece.pricingVersion ?? ''}`}
        {piece.agreedPayoutMinor !== null &&
          ` · the maker is paid ₹${(BigInt(piece.agreedPayoutMinor) / 100n).toString()}`}
      </p>
      {mayEdit &&
        piece.agreedPayoutMinor === null &&
        ['draft', 'documented', 'listed', 'returned'].includes(piece.state) && (
          <form onSubmit={payout.submit} aria-label={`Agree the payout of ${piece.piece}`}>
            <Button type="submit" variant="secondary" disabled={payout.busy}>
              Agree the maker’s payout at today’s rate
            </Button>
          </form>
        )}
      {mayEdit && ['draft', 'documented', 'returned'].includes(piece.state) && (
        <form
          onSubmit={price.submit}
          className="flex flex-wrap items-end gap-2"
          aria-label={`Price ${piece.piece}`}
        >
          <Field name="rupees" label="Shop price (₹, whole rupees)" required inputMode="numeric" />
          <Button type="submit" variant="secondary" disabled={price.busy}>
            Set the price
          </Button>
        </form>
      )}
      {feedback !== undefined && <Notice error>{feedback}</Notice>}
      {mayEdit && piece.state === 'draft' && (
        <form onSubmit={document.submit} aria-label={`Complete documentation of ${piece.piece}`}>
          <Button type="submit" variant="secondary" disabled={document.busy}>
            Documentation complete
          </Button>
        </form>
      )}
      {mayRetire &&
        withdrawable &&
        (codes.retirement.length === 0 ? (
          <Notice>
            No withdrawal reason has been written yet, so a piece cannot be withdrawn.
          </Notice>
        ) : (
          <form
            onSubmit={retire.submit}
            className="flex flex-wrap items-end gap-2"
            aria-label={`Withdraw ${piece.piece}`}
          >
            <Select name="reason" label="Why withdraw it" required>
              {codes.retirement.map((code) => (
                <option key={code} value={code}>
                  {codeLabel(code, codes.synthetic)}
                </option>
              ))}
            </Select>
            <Button type="submit" variant="secondary" disabled={retire.busy}>
              Withdraw the piece
            </Button>
          </form>
        ))}
    </div>
  );
}
