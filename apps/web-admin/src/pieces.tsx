import { adminOperations, type AdminInput, type AdminOutput } from '@kalakar/contracts/admin';
import { Button, Field, Notice, Select } from '@kalakar/ui';
import { useCallback, useEffect, useRef, useState } from 'react';
import { call, RequestError, type Session } from './api.js';
import { useForm, value } from './forms.js';
import { uuidV7 } from './ids.js';
import './pieces.css';
import { rupees } from './artisans.js';
import { PieceEvidence } from './evidence.js';
import { formatDateTime, labelOf, PanelResult, usePanel } from './panel.js';

// Pieces (checklist 1.36, DM-06): created in draft, the commercial state and the location shown apart,
// and hub-held only under a hold.rules version two founders put in force (decisions 0041, 0056).
type Piece = AdminOutput<'pieces'>[number];
type HoldRule = AdminInput<'createPiece'>['holdRules'][number];

/** DM-06 §09's four rules, in their order of precedence. */
const HOLD_RULES: readonly (readonly [HoldRule, string])[] = [
  ['corporate_stock', 'Corporate stock'],
  ['high_value', 'High value'],
  ['fragile', 'Fragile'],
  ['proven_seller', 'Proven seller'],
];
const ARTISAN_PATTERN = 'artisan_[0-7][0-9A-HJKMNP-TV-Z]{25}';
const CRAFT_PATTERN = 'craft_[0-7][0-9A-HJKMNP-TV-Z]{25}';
/** A request for the hold rules' approval, kept across reloads until it is used. */
const PENDING = 'kalakar-hold-rules-request';

const whole = (text: string): number | null => (text.trim() === '' ? null : Number(text));

export function PiecesScreen({
  session,
  stepUp,
}: {
  readonly session: Session;
  readonly stepUp: () => void;
}) {
  const may = (permission: string) => session.permissions.includes(permission);
  const [artisan, setArtisan] = useState<string>();
  const [creating, setCreating] = useState(false);
  const [revision, setRevision] = useState(0);
  const changed = useCallback(() => {
    setRevision((current) => current + 1);
  }, []);
  const loadRules = useCallback(() => call('holdRules', null), [revision]);
  const rules = usePanel(loadRules);
  return (
    <section className="piece-page" aria-labelledby="pieces-heading">
      <header>
        <div>
          <span className="kicker">Makers and pieces</span>
          <h1 id="pieces-heading">Pieces</h1>
        </div>
        {may('piece.create') && (
          <Button
            aria-expanded={creating}
            aria-controls="new-piece"
            onClick={() => {
              setCreating((current) => !current);
            }}
          >
            {creating ? 'Hide form' : 'Create a piece'}
          </Button>
        )}
      </header>
      <HoldRulesPanel
        rules={rules}
        mayPropose={may('engine.rule_version.approve')}
        stepUp={stepUp}
        onChanged={changed}
      />
      {may('piece.create') && (
        <div id="new-piece" hidden={!creating}>
          <CreatePiece
            mayHold={rules.result.kind === 'ready' && rules.result.data.inForce !== null}
            stepUp={stepUp}
            onCreated={(maker) => {
              setArtisan(maker);
              changed();
            }}
          />
        </div>
      )}
      <PieceList
        artisan={artisan}
        revision={revision}
        mayTag={may('piece.edit')}
        mayReport={may('artisan.availability.confirm_on_behalf')}
        mayRetire={may('piece.retire')}
        stepUp={stepUp}
        onChoose={setArtisan}
        onChanged={changed}
      />
    </section>
  );
}

function savedApproval() {
  try {
    const parsed = adminOperations.activateHoldRules.input.safeParse({
      approvalId: localStorage.getItem(PENDING),
    });
    return parsed.success ? parsed.data.approvalId : null;
  } catch {
    return null;
  }
}

function HoldRulesPanel({
  rules,
  mayPropose,
  stepUp,
  onChanged,
}: {
  readonly rules: ReturnType<typeof usePanel<AdminOutput<'holdRules'>>>;
  readonly mayPropose: boolean;
  readonly stepUp: () => void;
  readonly onChanged: () => void;
}) {
  const [pending, setPending] = useState(() => (mayPropose ? savedApproval() : null));
  const [storageError, setStorageError] = useState(false);
  function keep(requestId: string | null) {
    setPending(requestId);
    try {
      if (requestId === null) localStorage.removeItem(PENDING);
      else localStorage.setItem(PENDING, requestId);
      setStorageError(false);
    } catch {
      setStorageError(true);
    }
  }
  const ask = useForm(async (data) => {
    const { requestId } = await call('requestHoldRules', {
      justification: value(data, 'justification'),
    });
    keep(requestId);
  }, stepUp);
  const activate = useForm(async () => {
    if (pending === null) return;
    await call('activateHoldRules', { approvalId: pending });
    keep(null);
    onChanged();
  }, stepUp);
  const feedback = ask.feedback ?? activate.feedback;
  return (
    <section className="auth-panel piece-rules" aria-labelledby="hold-rules-heading">
      <h2 id="hold-rules-heading" className="font-semibold">
        Hold rules
      </h2>
      <PanelResult
        data={rules.result}
        retry={rules.reload}
        render={(view) => (
          <div className="grid gap-3">
            {view.inForce === null ? (
              <Notice>
                No hold rules are in force, so no piece can be held at the hub yet. Version 1 names
                the four rules and no figure: whoever creates a piece ticks which apply.
              </Notice>
            ) : (
              <p className="rule-version">
                Version {view.inForce.version} in force since {formatDateTime(view.inForce.since)}.
              </p>
            )}
            <ol aria-label="Hold rules in order">
              {HOLD_RULES.map(([rule, label], index) => (
                <li key={rule}>
                  <span>Rule {index + 1}</span>
                  <strong>{label}</strong>
                </li>
              ))}
            </ol>
            <p className="text-sm text-muted">
              The first matching rule decides the hold. Select all that apply when creating a
              hub-held piece.
            </p>
            {storageError && (
              <Notice error>
                This browser could not update the saved request. Keep this view open and check
                Approvals before trying again.
              </Notice>
            )}
            {feedback !== undefined && <Notice error>{feedback}</Notice>}
            {mayPropose && view.proposable !== null && pending === null && (
              <form
                onSubmit={ask.submit}
                className="grid max-w-xl gap-2"
                aria-label="Ask for hold rules"
              >
                <Field
                  name="justification"
                  label="Why version 1 now"
                  required
                  minLength={10}
                  maxLength={500}
                />
                <div>
                  <Button type="submit" disabled={ask.busy}>
                    Ask another founder to approve version {view.proposable.version}
                  </Button>
                </div>
              </form>
            )}
            {mayPropose && pending !== null && view.proposable !== null && (
              <form onSubmit={activate.submit} className="grid gap-2">
                <p className="text-sm">
                  Asked for approval: request <span className="font-mono text-xs">{pending}</span>.
                  Once another founder has approved it in Approvals, put it in force here.
                </p>
                <div>
                  <Button type="submit" disabled={activate.busy}>
                    Put hold rules in force
                  </Button>
                </div>
              </form>
            )}
          </div>
        )}
      />
    </section>
  );
}

function CreatePiece({
  mayHold,
  stepUp,
  onCreated,
}: {
  readonly stepUp: () => void;
  readonly mayHold: boolean;
  readonly onCreated: (artisan: string) => void;
}) {
  const [pieceId, setPieceId] = useState(uuidV7);
  const [hub, setHub] = useState(false);
  const [made, setMade] = useState<string>();
  const create = useForm(async (data) => {
    const length = whole(value(data, 'length'));
    const width = whole(value(data, 'width'));
    const height = whole(value(data, 'height'));
    const sizes = [length, width, height];
    if (sizes.some((size) => size === null) && sizes.some((size) => size !== null)) {
      throw new RequestError({ status: 422, title: 'Give all three measurements, or none.' }, null);
    }
    const selected = hub
      ? HOLD_RULES.map(([rule]) => rule).filter((rule) => data.get(rule) === 'yes')
      : [];
    if (hub && (!mayHold || selected.length === 0))
      throw new RequestError(
        {
          status: 422,
          title: 'Hub storage needs active hold rules and at least one matching rule.',
        },
        null,
      );
    const piece = await call('createPiece', {
      pieceId,
      artisan: value(data, 'artisan').trim(),
      craft: value(data, 'craft').trim(),
      stockPosture: hub ? 'hub_held' : 'village_held',
      holdRules: selected,
      dimensionsMm:
        length === null || width === null || height === null ? null : { length, width, height },
      weightG: whole(value(data, 'weight')),
    });
    setMade(`${piece.piece} is created, in draft, with its maker.`);
    setPieceId(uuidV7());
    setHub(false);
    onCreated(piece.artisan);
  }, stepUp);
  return (
    <section className="auth-panel grid gap-3 p-5" aria-labelledby="create-piece-heading">
      <h2 id="create-piece-heading" className="font-semibold">
        Create a piece
      </h2>
      {made !== undefined && <Notice>{made}</Notice>}
      {create.feedback !== undefined && <Notice error>{create.feedback}</Notice>}
      <form
        key={pieceId}
        onSubmit={create.submit}
        className="grid max-w-xl gap-3"
        aria-label="Create a piece"
      >
        <Field name="artisan" label="Artisan" required pattern={ARTISAN_PATTERN} hint="artisan_…" />
        <Field name="craft" label="Craft" required pattern={CRAFT_PATTERN} hint="craft_…" />
        <Select
          label="Where it is kept"
          value={hub ? 'hub_held' : 'village_held'}
          onChange={(event) => {
            setHub(event.target.value === 'hub_held');
          }}
        >
          <option value="village_held">With the artisan, in the village</option>
          <option disabled={!mayHold} value="hub_held">
            At the hub, under a hold rule
          </option>
        </Select>
        {hub && (
          <fieldset className="grid gap-1">
            <legend className="text-sm font-semibold">Hold rules that apply</legend>
            {HOLD_RULES.map(([rule, label]) => (
              <label key={rule} className="flex items-center gap-2 text-sm">
                <input type="checkbox" name={rule} value="yes" />
                {label}
              </label>
            ))}
          </fieldset>
        )}
        <div className="grid gap-2 sm:grid-cols-3">
          <Field name="length" label="Length (mm)" type="number" min={1} step={1} />
          <Field name="width" label="Width (mm)" type="number" min={1} step={1} />
          <Field name="height" label="Height (mm)" type="number" min={1} step={1} />
        </div>
        <Field name="weight" label="Weight (g)" type="number" min={1} step={1} />
        <div>
          <Button type="submit" disabled={create.busy}>
            Create piece
          </Button>
        </div>
      </form>
    </section>
  );
}

function PieceList({
  artisan,
  revision,
  mayTag,
  mayReport,
  mayRetire,
  stepUp,
  onChoose,
  onChanged,
}: {
  readonly artisan: string | undefined;
  readonly revision: number;
  readonly mayTag: boolean;
  readonly mayReport: boolean;
  readonly mayRetire: boolean;
  readonly stepUp: () => void;
  readonly onChoose: (artisan: string) => void;
  readonly onChanged: () => void;
}) {
  const choose = useForm(async (data) => {
    onChoose(value(data, 'artisan').trim());
    return Promise.resolve();
  });
  return (
    <section className="piece-list" aria-labelledby="piece-list-heading">
      <div className="piece-lookup">
        <div>
          <h2 id="piece-list-heading" className="font-semibold">
            A maker’s pieces
          </h2>
          <p className="text-sm text-muted">
            Track the sale and the location separately. A sold piece may still be at the hub.
          </p>
        </div>
        <form
          key={artisan}
          onSubmit={choose.submit}
          className="flex flex-wrap items-end gap-2"
          aria-label="Show a maker's pieces"
        >
          <Field
            name="artisan"
            label="Artisan"
            defaultValue={artisan}
            required
            pattern={ARTISAN_PATTERN}
          />
          <Button type="submit" variant="secondary">
            Show pieces
          </Button>
        </form>
      </div>
      {artisan !== undefined && (
        <Pieces
          key={artisan}
          artisan={artisan}
          revision={revision}
          mayTag={mayTag}
          mayReport={mayReport}
          mayRetire={mayRetire}
          stepUp={stepUp}
          onChanged={onChanged}
        />
      )}
    </section>
  );
}

function Pieces({
  artisan,
  revision,
  mayTag,
  mayReport,
  mayRetire,
  stepUp,
  onChanged,
}: {
  readonly artisan: string;
  readonly revision: number;
  readonly mayTag: boolean;
  readonly mayReport: boolean;
  readonly mayRetire: boolean;
  readonly stepUp: () => void;
  readonly onChanged: () => void;
}) {
  const load = useCallback(() => call('pieces', { artisan }), [artisan, revision]);
  const pieces = usePanel(load);
  // The piece as the list last read it, so the panel shows what has changed.
  const [open, setOpen] = useState<string>();
  return (
    <PanelResult
      data={pieces.result}
      retry={pieces.reload}
      render={(list) => {
        const openPiece = list.find(({ piece }) => piece === open);
        return list.length === 0 ? (
          <Notice>No piece of {artisan} yet.</Notice>
        ) : (
          <>
            <div className="auth-panel piece-roster">
              <table className="w-full text-left text-sm" aria-label={`Pieces of ${artisan}`}>
                <thead>
                  <tr>
                    {['Piece', 'State', 'Where it is', 'How it is kept', 'Created', 'Record'].map(
                      (label) => (
                        <th key={label} scope="col">
                          {label}
                        </th>
                      ),
                    )}
                  </tr>
                </thead>
                <tbody>
                  {list.map((piece: Piece) => (
                    <tr key={piece.piece}>
                      <td>
                        <span aria-hidden="true">Piece</span>
                        <code>{piece.piece}</code>
                      </td>
                      <td>
                        <span aria-hidden="true">State</span>
                        <span className="piece-state" data-value={piece.state}>
                          {labelOf(piece.state)}
                        </span>
                      </td>
                      <td>
                        <span aria-hidden="true">Where it is</span>
                        <span className="piece-place" data-value={piece.location}>
                          {labelOf(piece.location)}
                        </span>
                      </td>
                      <td>
                        <span aria-hidden="true">How it is kept</span>
                        <span>
                          {labelOf(piece.stockPosture)}
                          {piece.holdRule !== null && (
                            <>
                              {' '}
                              · {labelOf(piece.holdRule)} (hold rules v{piece.holdRulesVersion})
                            </>
                          )}
                        </span>
                      </td>
                      <td>
                        <span aria-hidden="true">Created</span>
                        <time dateTime={piece.createdAt}>{formatDateTime(piece.createdAt)}</time>
                      </td>
                      <td>
                        <Button
                          id={'open-' + piece.piece}
                          variant="secondary"
                          aria-label={`Open ${piece.piece}`}
                          aria-expanded={piece.piece === open}
                          onClick={() => {
                            setOpen(piece.piece);
                          }}
                        >
                          Open
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="piece-count">
              {list.length} {list.length === 1 ? 'piece' : 'pieces'} ·{' '}
              {list.filter((item) => item.state === 'listed').length} listed ·{' '}
              {list.filter((item) => item.state === 'reserved').length} reserved
            </p>
            {openPiece !== undefined && (
              <PieceRecord
                key={openPiece.piece}
                piece={openPiece}
                mayTag={mayTag}
                mayReport={mayReport}
                mayRetire={mayRetire}
                stepUp={stepUp}
                onChanged={onChanged}
                close={() => {
                  setOpen(undefined);
                  document.getElementById('open-' + openPiece.piece)?.focus();
                }}
              />
            )}
          </>
        );
      }}
    />
  );
}

function PieceRecord({
  piece,
  mayTag,
  mayReport,
  mayRetire,
  stepUp,
  onChanged,
  close,
}: {
  readonly piece: Piece;
  readonly mayTag: boolean;
  readonly mayReport: boolean;
  readonly mayRetire: boolean;
  readonly stepUp: () => void;
  readonly onChanged: () => void;
  readonly close: () => void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus();
  }, []);
  // Undefined until the first visit to Reports. Keep edits if the tag is viewed again.
  const [evidence, setEvidence] = useState<boolean>();
  const loadCodes = useCallback(
    () => (mayTag ? call('tagCodes', null) : Promise.resolve(null)),
    [mayTag],
  );
  const codes = usePanel(loadCodes);
  const size = piece.dimensionsMm;
  return (
    <section aria-labelledby="piece-heading" className="piece-record">
      <div className="piece-title">
        <div>
          <span className="kicker">Piece · {piece.craft}</span>
          <h2 tabIndex={-1} id="piece-heading" ref={heading}>
            {piece.piece}
          </h2>
          <span className="piece-state" data-value={piece.state}>
            {labelOf(piece.state)}
          </span>{' '}
          <span className="piece-place" data-value={piece.location}>
            {labelOf(piece.location)}
          </span>
        </div>
        <Button variant="secondary" onClick={close}>
          Close piece
        </Button>
      </div>
      <dl className="auth-panel">
        <div>
          <dt>Maker</dt>
          <dd>
            <code>{piece.artisan}</code>
          </dd>
        </div>
        <div>
          <dt>Kept</dt>
          <dd>
            {labelOf(piece.stockPosture)}
            {piece.holdRule !== null && <> · {labelOf(piece.holdRule)}</>}
          </dd>
        </div>
        <div>
          <dt>Size L × W × H</dt>
          <dd>
            {size
              ? `${String(size.length)} × ${String(size.width)} × ${String(size.height)} mm`
              : '—'}
          </dd>
        </div>
        <div>
          <dt>Weight</dt>
          <dd>{piece.weightG === null ? '—' : String(piece.weightG) + ' g'}</dd>
        </div>
        <div>
          <dt>Shop price</dt>
          <dd>{piece.shopPriceMinor === null ? '—' : rupees(piece.shopPriceMinor)}</dd>
        </div>
        <div>
          <dt>Created</dt>
          <dd>{formatDateTime(piece.createdAt)}</dd>
        </div>
      </dl>
      <div className="desk-tabs" role="group" aria-label="Piece record">
        <button
          type="button"
          aria-pressed={!evidence}
          onClick={() => {
            if (evidence) setEvidence(false);
          }}
        >
          Tag
        </button>
        <button
          type="button"
          aria-pressed={evidence ?? false}
          onClick={() => {
            setEvidence(true);
          }}
        >
          Reports and notes
        </button>
      </div>
      <div hidden={evidence ?? false} className="auth-panel piece-tag">
        <span className="kicker">Verification code</span>
        <TagCell
          key={piece.tag?.tagId ?? 'unprinted'}
          piece={piece}
          mayTag={mayTag}
          codes={codes.result.kind === 'ready' ? codes.result.data : null}
          stepUp={stepUp}
          onChanged={onChanged}
        />
        {codes.result.kind === 'error' && (
          <PanelResult data={codes.result} retry={codes.reload} render={() => null} />
        )}
      </div>
      {evidence !== undefined && (
        <div hidden={!evidence}>
          <PieceEvidence
            piece={piece}
            mayNote={mayTag}
            mayReport={mayReport}
            mayRetire={mayRetire}
            stepUp={stepUp}
            onChanged={onChanged}
          />
        </div>
      )}
    </section>
  );
}

/**
 * The piece's verification reference, the path its tag's QR code points at, and the live tag (1.37,
 * DM-06 §07). A reprint retires the live tag for a reason; the reference never changes.
 */
function TagCell({
  piece,
  mayTag,
  codes,
  stepUp,
  onChanged,
}: {
  readonly piece: Piece;
  readonly mayTag: boolean;
  readonly codes: AdminOutput<'tagCodes'> | null;
  readonly stepUp: () => void;
  readonly onChanged: () => void;
}) {
  // Keep the same ID for retries. Only a new live tag starts a new print operation.
  const [tagId] = useState(uuidV7);
  const [recorded, setRecorded] = useState(false);
  const [ending, setEnding] = useState<TagEnding>('damaged');
  const print = useForm(async () => {
    await call('printTag', { piece: piece.piece, tagId });
    setRecorded(true);
    onChanged();
  }, stepUp);
  const reprint = useForm(async (data) => {
    await call('reprintTag', {
      piece: piece.piece,
      tagId,
      ending,
      reasonCode: value(data, 'reason'),
    });
    setRecorded(true);
    onChanged();
  }, stepUp);
  if (piece.verificationRef === null) {
    return <span className="text-sm">No reference yet</span>;
  }
  const feedback = print.feedback ?? reprint.feedback;
  return (
    <div className="grid gap-1 text-sm">
      <span className="font-mono" aria-label={`Reference of ${piece.piece}`}>
        {piece.verificationRef}
      </span>
      <span className="font-mono text-xs">{verifyPathOf(piece.verificationRef)}</span>
      {feedback !== undefined && <Notice error>{feedback}</Notice>}
      {piece.tag === null ? (
        mayTag && (
          <form onSubmit={print.submit} aria-label={`Print tag for ${piece.piece}`}>
            <Button type="submit" variant="secondary" disabled={print.busy || recorded}>
              Record tag printed
            </Button>
          </form>
        )
      ) : (
        <>
          <span>
            Tag {piece.tag.seq} put on {formatDateTime(piece.tag.printedAt)}
          </span>
          {mayTag && codes !== null && codes.reasons.length > 0 && (
            <details>
              <summary>Reprint the tag</summary>
              <form
                onSubmit={reprint.submit}
                className="grid gap-2"
                aria-label={`Reprint tag for ${piece.piece}`}
              >
                <Select
                  name="ending"
                  label="What happened to the old one"
                  value={ending}
                  onChange={(event) => {
                    setEnding(event.currentTarget.value as TagEnding);
                  }}
                  required
                >
                  <option value="damaged">Damaged</option>
                  <option value="replaced">Replaced</option>
                  <option value="destroyed">Destroyed</option>
                </Select>
                <Select name="reason" label="Reason" required>
                  {codes.reasons.filter(fits(ending)).map((code) => (
                    <option key={code} value={code}>
                      {code.startsWith('TAG.SYNTHETIC') ? `${code} (synthetic, for testing)` : code}
                    </option>
                  ))}
                </Select>
                <div>
                  <Button type="submit" variant="secondary" disabled={reprint.busy || recorded}>
                    Record the reprint
                  </Button>
                </div>
              </form>
            </details>
          )}
        </>
      )}
    </div>
  );
}

type TagEnding = AdminInput<'reprintTag'>['ending'];
const ENDINGS: readonly TagEnding[] = ['damaged', 'replaced', 'destroyed'];

/** Whether a reason may go with this ending: one that only says how a tag ended has its own. */
function fits(ending: TagEnding): (code: string) => boolean {
  const said = (one: TagEnding) => `TAG.${one.toUpperCase()}`;
  return (code) => code === said(ending) || !ENDINGS.some((one) => code === said(one));
}

/** Where the tag's QR code points, below the shop's address (DM-07 §08). */
function verifyPathOf(reference: string): string {
  return `/verify/${reference}`;
}
