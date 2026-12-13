import type { AdminInput, AdminOutput } from '@kalakar/contracts/admin';
import { Button, Field, Notice, Select } from '@kalakar/ui';
import { useCallback, useState } from 'react';
import { call, type Session } from './api.js';
import { useForm, value } from './forms.js';
import { uuidV7 } from './ids.js';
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
  const [revision, setRevision] = useState(0);
  const changed = useCallback(() => {
    setRevision((current) => current + 1);
  }, []);
  return (
    <section className="grid gap-5" aria-labelledby="pieces-heading">
      <h1 id="pieces-heading" className="text-2xl font-semibold">
        Pieces
      </h1>
      <HoldRulesPanel
        revision={revision}
        mayPropose={may('engine.rule_version.approve')}
        stepUp={stepUp}
        onChanged={changed}
      />
      {may('piece.create') && (
        <CreatePiece
          stepUp={stepUp}
          onCreated={(maker) => {
            setArtisan(maker);
            changed();
          }}
        />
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

function HoldRulesPanel({
  revision,
  mayPropose,
  stepUp,
  onChanged,
}: {
  readonly revision: number;
  readonly mayPropose: boolean;
  readonly stepUp: () => void;
  readonly onChanged: () => void;
}) {
  // A new function for each revision, so that the panel reads the rules again after a change.
  const load = useCallback(() => call('holdRules', null), [revision]);
  const rules = usePanel(load);
  const [pending, setPending] = useState(() => localStorage.getItem(PENDING));
  const ask = useForm(async (data) => {
    const { requestId } = await call('requestHoldRules', {
      justification: value(data, 'justification'),
    });
    localStorage.setItem(PENDING, requestId);
    setPending(requestId);
  }, stepUp);
  const activate = useForm(async () => {
    if (pending === null) return;
    await call('activateHoldRules', { approvalId: pending });
    localStorage.removeItem(PENDING);
    setPending(null);
    onChanged();
  }, stepUp);
  const feedback = ask.feedback ?? activate.feedback;
  return (
    <section className="auth-panel grid gap-3 p-5" aria-labelledby="hold-rules-heading">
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
              <p className="text-sm">
                Version {view.inForce.version} in force since {formatDateTime(view.inForce.since)}.
                Precedence: {HOLD_RULES.map(([, label]) => label).join(', then ')}.
              </p>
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
  stepUp,
  onCreated,
}: {
  readonly stepUp: () => void;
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
      throw new Error('Give all three measurements, or none.');
    }
    const piece = await call('createPiece', {
      pieceId,
      artisan: value(data, 'artisan').trim(),
      craft: value(data, 'craft').trim(),
      stockPosture: hub ? 'hub_held' : 'village_held',
      holdRules: hub
        ? HOLD_RULES.map(([rule]) => rule).filter((rule) => data.get(rule) === 'yes')
        : [],
      dimensionsMm:
        length === null || width === null || height === null ? null : { length, width, height },
      weightG: whole(value(data, 'weight')),
    });
    setMade(`${piece.piece} is created, in draft, with its maker.`);
    setPieceId(uuidV7());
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
          <option value="hub_held">At the hub, under a hold rule</option>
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
        <div className="grid grid-cols-3 gap-2">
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
    <section className="auth-panel grid gap-3 p-5" aria-labelledby="piece-list-heading">
      <h2 id="piece-list-heading" className="font-semibold">
        A maker’s pieces
      </h2>
      <form
        onSubmit={choose.submit}
        className="flex flex-wrap items-end gap-2"
        aria-label="Show a maker's pieces"
      >
        <Field name="artisan" label="Artisan" required pattern={ARTISAN_PATTERN} />
        <Button type="submit" variant="secondary">
          Show pieces
        </Button>
      </form>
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
  const loadCodes = useCallback(() => call('tagCodes', null), []);
  const codes = usePanel(loadCodes);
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
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm" aria-label={`Pieces of ${artisan}`}>
              <thead>
                <tr>
                  <th scope="col">Piece</th>
                  <th scope="col">State</th>
                  <th scope="col">Where</th>
                  <th scope="col">Kept</th>
                  <th scope="col">Reference and tag</th>
                  <th scope="col">Created</th>
                  <th scope="col">Evidence</th>
                </tr>
              </thead>
              <tbody>
                {list.map((piece: Piece) => (
                  <tr key={piece.piece}>
                    <td className="break-all font-mono text-xs">{piece.piece}</td>
                    <td>{labelOf(piece.state)}</td>
                    <td>{labelOf(piece.location)}</td>
                    <td>
                      {labelOf(piece.stockPosture)}
                      {piece.holdRule !== null && (
                        <>
                          {' '}
                          · {labelOf(piece.holdRule)} (hold rules v{piece.holdRulesVersion})
                        </>
                      )}
                    </td>
                    <td>
                      <TagCell
                        piece={piece}
                        mayTag={mayTag}
                        codes={codes.result.kind === 'ready' ? codes.result.data : null}
                        stepUp={stepUp}
                        onChanged={onChanged}
                      />
                    </td>
                    <td>{formatDateTime(piece.createdAt)}</td>
                    <td>
                      <Button
                        variant="secondary"
                        aria-label={`Reports and notes of ${piece.piece}`}
                        onClick={() => {
                          setOpen(piece.piece);
                        }}
                      >
                        Reports and notes
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {openPiece !== undefined && (
              <PieceEvidence
                key={openPiece.piece}
                piece={openPiece}
                mayNote={mayTag}
                mayReport={mayReport}
                mayRetire={mayRetire}
                stepUp={stepUp}
                onChanged={onChanged}
              />
            )}
          </div>
        );
      }}
    />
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
  const [tagId, setTagId] = useState(uuidV7);
  const [ending, setEnding] = useState<TagEnding>('damaged');
  const print = useForm(async () => {
    await call('printTag', { piece: piece.piece, tagId });
    setTagId(uuidV7());
    onChanged();
  }, stepUp);
  const reprint = useForm(async (data) => {
    await call('reprintTag', {
      piece: piece.piece,
      tagId,
      ending,
      reasonCode: value(data, 'reason'),
    });
    setTagId(uuidV7());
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
            <Button type="submit" variant="secondary" disabled={print.busy}>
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
                  <Button type="submit" variant="secondary" disabled={reprint.busy}>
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
