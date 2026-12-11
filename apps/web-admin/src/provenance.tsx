import type { AdminOutput } from '@kalakar/contracts/admin';
import { Button, Field, Notice, Select } from '@kalakar/ui';
import { useCallback, useState } from 'react';
import { call, type Session } from './api.js';
import { useForm, value } from './forms.js';
import { uuidV7 } from './ids.js';
import { formatDateTime, labelOf, PanelResult, usePanel } from './panel.js';

// Provenance (checklist 1.40–1.44, DM-07): a piece's chain as it was recorded, the GI registrations
// the Registry granted, and claims that a piece falls inside one, each verified by a second person.
// No GI code has been written yet (decision 0061): only test accounts see the labelled synthetic ones.
type Registration = AdminOutput<'giRegistrations'>[number];
type Claim = AdminOutput<'giClaimsAwaiting'>[number];
type Codes = AdminOutput<'giCodes'>;

const PIECE_PATTERN = 'piece_[0-7][0-9A-HJKMNP-TV-Z]{25}';

/** `GiClaimRecorded` as "GI claim recorded". */
function typeLabel(type: string): string {
  const spaced = type.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();
  return (spaced.charAt(0).toUpperCase() + spaced.slice(1)).replace(/^Gi /, 'GI ');
}
const CRAFT_PATTERN = 'craft_[0-7][0-9A-HJKMNP-TV-Z]{25}';

export function ProvenanceScreen({
  session,
  stepUp,
}: {
  readonly session: Session;
  readonly stepUp: () => void;
}) {
  const may = (permission: string) => session.permissions.includes(permission);
  const [piece, setPiece] = useState<string>();
  const [revision, setRevision] = useState(0);
  const changed = useCallback(() => {
    setRevision((current) => current + 1);
  }, []);
  const loadCodes = useCallback(() => call('giCodes', null), []);
  const codes = usePanel(loadCodes);
  const loadRegistrations = useCallback(() => call('giRegistrations', null), [revision]);
  const registrations = usePanel(loadRegistrations);
  const choose = useForm(async (data) => {
    setPiece(value(data, 'piece').trim());
    return Promise.resolve();
  });
  return (
    <section className="grid gap-5" aria-labelledby="provenance-heading">
      <h1 id="provenance-heading" className="text-2xl font-semibold">
        Provenance
      </h1>
      <section className="auth-panel grid gap-3 p-5" aria-labelledby="chain-heading">
        <h2 id="chain-heading" className="font-semibold">
          A piece’s record
        </h2>
        <form onSubmit={choose.submit} className="flex flex-wrap items-end gap-2">
          <Field name="piece" label="Piece" required pattern={PIECE_PATTERN} hint="piece_…" />
          <Button type="submit" variant="secondary">
            Show record
          </Button>
        </form>
        {piece !== undefined && codes.result.kind === 'ready' && (
          <PieceRecord
            key={piece}
            piece={piece}
            revision={revision}
            codes={codes.result.data}
            registrations={registrations.result.kind === 'ready' ? registrations.result.data : []}
            mayClaim={may('provenance.gi.claim')}
            stepUp={stepUp}
            onChanged={changed}
          />
        )}
      </section>
      {may('provenance.gi.verify') && codes.result.kind === 'ready' && (
        <AwaitingClaims
          revision={revision}
          codes={codes.result.data}
          stepUp={stepUp}
          onChanged={changed}
        />
      )}
      <section className="auth-panel grid gap-3 p-5" aria-labelledby="gi-heading">
        <h2 id="gi-heading" className="font-semibold">
          GI registrations
        </h2>
        <PanelResult
          data={registrations.result}
          retry={registrations.reload}
          render={(list) => (
            <RegistrationList
              list={list}
              mayEdit={may('provenance.gi.registry.edit')}
              stepUp={stepUp}
              onChanged={changed}
            />
          )}
        />
        {may('provenance.gi.registry.edit') && (
          <RecordRegistration stepUp={stepUp} onChanged={changed} />
        )}
      </section>
    </section>
  );
}

function CodeChoice({
  name,
  label,
  list,
  synthetic,
}: {
  readonly name: string;
  readonly label: string;
  readonly list: readonly string[];
  readonly synthetic: boolean;
}) {
  if (list.length === 0) {
    return (
      <Notice>
        No {label.toLowerCase()} code has been written yet, so this cannot be recorded. Operations
        writes them with the people who visit the clusters.
      </Notice>
    );
  }
  return (
    <Select name={name} label={label} required>
      {list.map((code) => (
        <option key={code} value={code}>
          {synthetic ? `${code} (synthetic, for testing)` : code}
        </option>
      ))}
    </Select>
  );
}

function PieceRecord({
  piece,
  revision,
  codes,
  registrations,
  mayClaim,
  stepUp,
  onChanged,
}: {
  readonly piece: string;
  readonly revision: number;
  readonly codes: Codes;
  readonly registrations: readonly Registration[];
  readonly mayClaim: boolean;
  readonly stepUp: () => void;
  readonly onChanged: () => void;
}) {
  const load = useCallback(() => call('provenance', { piece }), [piece, revision]);
  const record = usePanel(load);
  const [claimId, setClaimId] = useState(uuidV7);
  const claim = useForm(async (data) => {
    await call('claimGi', {
      claim: claimId,
      piece,
      registration: value(data, 'registration'),
      basis: value(data, 'basis'),
    });
    setClaimId(uuidV7());
    onChanged();
  }, stepUp);
  const withdraw = useForm(async (data) => {
    await call('withdrawGiClaim', {
      withdrawalId: uuidV7(),
      claim: value(data, 'claim'),
      reasonCode: value(data, 'reason'),
    });
    onChanged();
  }, stepUp);
  const live = registrations.filter((registration) => registration.status === 'registered');
  return (
    <PanelResult
      data={record.result}
      retry={record.reload}
      render={(view) => {
        const verified = view.giClaims.filter(
          (row) =>
            row.decision === 'verified' &&
            !view.giClaims.some((later) => later.supersedes === row.claim),
        );
        return (
          <div className="grid gap-4">
            <p className="text-sm">
              Verification reference{' '}
              <strong className="font-mono" aria-label="Verification reference">
                {view.verificationRef}
              </strong>
              , minted {formatDateTime(view.mintedAt)}.{' '}
              {view.brokenAt === null ? (
                <span>The whole chain verifies.</span>
              ) : (
                <strong>The chain stops adding up at position {view.brokenAt}.</strong>
              )}
            </p>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm" aria-label={`Record of ${piece}`}>
                <thead>
                  <tr>
                    <th scope="col">#</th>
                    <th scope="col">What happened</th>
                    <th scope="col">When</th>
                    <th scope="col">Reason</th>
                    <th scope="col">By</th>
                  </tr>
                </thead>
                <tbody>
                  {view.links.map((link) => (
                    <tr key={link.seq}>
                      <td>{link.seq}</td>
                      <td>
                        {typeLabel(link.type)}
                        {link.asset !== null && (
                          <span className="block font-mono text-xs">{link.asset}</span>
                        )}
                      </td>
                      <td>
                        {formatDateTime(link.occurredAt)}
                        {link.confidence === 'reported' && ' (reported)'}
                      </td>
                      <td>{link.reasonCode ?? '—'}</td>
                      <td className="break-all font-mono text-xs">{link.actor}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {view.giClaims.length > 0 && (
              <table className="w-full text-left text-sm" aria-label={`GI claims of ${piece}`}>
                <thead>
                  <tr>
                    <th scope="col">#</th>
                    <th scope="col">Registration</th>
                    <th scope="col">Decision</th>
                    <th scope="col">Basis or reason</th>
                  </tr>
                </thead>
                <tbody>
                  {view.giClaims.map((row) => (
                    <tr key={row.claim}>
                      <td>{row.seq}</td>
                      <td>{row.giName}</td>
                      <td>{labelOf(row.decision)}</td>
                      <td>{row.reasonCode ?? row.basis}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {claim.feedback !== undefined && <Notice error>{claim.feedback}</Notice>}
            {withdraw.feedback !== undefined && <Notice error>{withdraw.feedback}</Notice>}
            {mayClaim && live.length > 0 && (
              <form
                key={claimId}
                onSubmit={claim.submit}
                className="grid max-w-xl gap-2"
                aria-label="Claim a GI"
              >
                <Select name="registration" label="GI registration" required>
                  {live.map((registration) => (
                    <option key={registration.registration} value={registration.registration}>
                      {registration.giName} ({registration.registrationNumber})
                    </option>
                  ))}
                </Select>
                <CodeChoice
                  name="basis"
                  label="Basis"
                  list={codes.bases}
                  synthetic={codes.synthetic}
                />
                {codes.bases.length > 0 && (
                  <div>
                    <Button type="submit" disabled={claim.busy}>
                      Claim this GI for the piece
                    </Button>
                  </div>
                )}
              </form>
            )}
            {mayClaim && verified.length > 0 && (
              <form
                onSubmit={withdraw.submit}
                className="grid max-w-xl gap-2"
                aria-label="Withdraw a GI claim"
              >
                <Select name="claim" label="Verified claim" required>
                  {verified.map((row) => (
                    <option key={row.claim} value={row.claim}>
                      {row.giName}
                    </option>
                  ))}
                </Select>
                <CodeChoice
                  name="reason"
                  label="Withdrawal reason"
                  list={codes.withdrawals}
                  synthetic={codes.synthetic}
                />
                {codes.withdrawals.length > 0 && (
                  <div>
                    <Button type="submit" variant="secondary" disabled={withdraw.busy}>
                      Withdraw the claim
                    </Button>
                  </div>
                )}
              </form>
            )}
          </div>
        );
      }}
    />
  );
}

function AwaitingClaims({
  revision,
  codes,
  stepUp,
  onChanged,
}: {
  readonly revision: number;
  readonly codes: Codes;
  readonly stepUp: () => void;
  readonly onChanged: () => void;
}) {
  const load = useCallback(() => call('giClaimsAwaiting', null), [revision]);
  const awaiting = usePanel(load);
  return (
    <section className="auth-panel grid gap-3 p-5" aria-labelledby="awaiting-heading">
      <h2 id="awaiting-heading" className="font-semibold">
        GI claims waiting for a second person
      </h2>
      <PanelResult
        data={awaiting.result}
        retry={awaiting.reload}
        render={(list) =>
          list.length === 0 ? (
            <Notice>No claim is waiting.</Notice>
          ) : (
            <ul className="grid gap-3">
              {list.map((claim) => (
                <Decide
                  key={claim.claim}
                  claim={claim}
                  codes={codes}
                  stepUp={stepUp}
                  onChanged={onChanged}
                />
              ))}
            </ul>
          )
        }
      />
    </section>
  );
}

function Decide({
  claim,
  codes,
  stepUp,
  onChanged,
}: {
  readonly claim: Claim;
  readonly codes: Codes;
  readonly stepUp: () => void;
  readonly onChanged: () => void;
}) {
  const [decisionId] = useState(uuidV7);
  const [refusing, setRefusing] = useState(false);
  const decide = useForm(async (data) => {
    await call('decideGiClaim', {
      decisionId,
      claim: claim.claim,
      decision: refusing ? 'refused' : 'verified',
      reasonCode: refusing ? value(data, 'reason') : null,
    });
    onChanged();
  }, stepUp);
  return (
    <li className="grid gap-2 border-t border-[#dce1d8] pt-3 text-sm">
      <p>
        <span className="font-mono text-xs">{claim.piece}</span> under {claim.giName}, basis{' '}
        {claim.basis}, claimed by <span className="font-mono text-xs">{claim.claimedBy}</span>{' '}
        {formatDateTime(claim.occurredAt)}.
      </p>
      {decide.feedback !== undefined && <Notice error>{decide.feedback}</Notice>}
      <form onSubmit={decide.submit} className="grid max-w-xl gap-2" aria-label="Decide a GI claim">
        <Select
          label="Decision"
          value={refusing ? 'refused' : 'verified'}
          onChange={(event) => {
            setRefusing(event.target.value === 'refused');
          }}
        >
          <option value="verified">Verify: the maker is entitled</option>
          <option value="refused">Refuse</option>
        </Select>
        {refusing && (
          <CodeChoice
            name="reason"
            label="Refusal reason"
            list={codes.refusals}
            synthetic={codes.synthetic}
          />
        )}
        {(!refusing || codes.refusals.length > 0) && (
          <div>
            <Button type="submit" disabled={decide.busy}>
              {refusing ? 'Refuse the claim' : 'Verify the claim'}
            </Button>
          </div>
        )}
      </form>
    </li>
  );
}

function RegistrationList({
  list,
  mayEdit,
  stepUp,
  onChanged,
}: {
  readonly list: readonly Registration[];
  readonly mayEdit: boolean;
  readonly stepUp: () => void;
  readonly onChanged: () => void;
}) {
  if (list.length === 0) return <Notice>No GI registration is recorded yet.</Notice>;
  return (
    <ul className="grid gap-3">
      {list.map((registration) => (
        <li key={registration.registration} className="grid gap-1 text-sm">
          <p>
            <strong>{registration.giName}</strong> · {registration.registrationNumber} · class{' '}
            {registration.giClass} · {labelOf(registration.status)} until {registration.validUntil}
          </p>
          <p>Protects: {registration.protectedScope}</p>
          {mayEdit && registration.status !== 'removed' && (
            <ChangeRegistration registration={registration} stepUp={stepUp} onChanged={onChanged} />
          )}
        </li>
      ))}
    </ul>
  );
}

function ChangeRegistration({
  registration,
  stepUp,
  onChanged,
}: {
  readonly registration: Registration;
  readonly stepUp: () => void;
  readonly onChanged: () => void;
}) {
  const change = useForm(async (data) => {
    await call('changeGiRegistration', {
      registration: registration.registration,
      status: value(data, 'status') as Registration['status'],
      journalNumber: value(data, 'journal').trim(),
      validUntil: value(data, 'validUntil'),
    });
    onChanged();
  }, stepUp);
  return (
    <form
      onSubmit={change.submit}
      className="flex flex-wrap items-end gap-2"
      aria-label={`Change ${registration.registrationNumber}`}
    >
      {change.feedback !== undefined && <Notice error>{change.feedback}</Notice>}
      <Select name="status" label="Status" defaultValue={registration.status}>
        <option value="registered">Registered</option>
        <option value="lapsed">Lapsed</option>
        <option value="removed">Removed</option>
      </Select>
      <Field name="journal" label="Journal" required defaultValue={registration.journalNumber} />
      <Field
        name="validUntil"
        label="Valid until"
        type="date"
        required
        defaultValue={registration.validUntil}
      />
      <Button type="submit" variant="secondary" disabled={change.busy}>
        Record the change
      </Button>
    </form>
  );
}

function RecordRegistration({
  stepUp,
  onChanged,
}: {
  readonly stepUp: () => void;
  readonly onChanged: () => void;
}) {
  const [registration, setRegistration] = useState(uuidV7);
  const record = useForm(async (data) => {
    const text = (name: string) => value(data, name).trim();
    await call('recordGiRegistration', {
      registration,
      registrationNumber: text('registrationNumber'),
      applicationNumber: text('applicationNumber'),
      giName: text('giName'),
      giClass: Number(text('giClass')),
      goodsDescription: text('goodsDescription'),
      protectedScope: text('protectedScope'),
      registeredProprietor: text('registeredProprietor'),
      territory: text('territory'),
      journalNumber: text('journalNumber'),
      craft: text('craft'),
      registeredOn: text('registeredOn'),
      validUntil: text('validUntil'),
    });
    setRegistration(uuidV7());
    onChanged();
  }, stepUp);
  return (
    <form
      key={registration}
      onSubmit={record.submit}
      className="grid max-w-xl gap-2 border-t border-[#dce1d8] pt-3"
      aria-label="Record a GI registration"
    >
      <p className="text-sm">
        Type each fact exactly as the Registry publishes it: once recorded, they cannot be edited.
      </p>
      {record.feedback !== undefined && <Notice error>{record.feedback}</Notice>}
      <Field name="registrationNumber" label="Registration number" required maxLength={60} />
      <Field name="applicationNumber" label="Application number" required maxLength={60} />
      <Field name="giName" label="Indication, as registered" required maxLength={200} />
      <Field name="giClass" label="Class" type="number" min={1} max={45} step={1} required />
      <Field name="goodsDescription" label="Goods covered" required maxLength={2000} />
      <Field name="protectedScope" label="What it protects" required maxLength={2000} />
      <Field name="registeredProprietor" label="Registered proprietor" required maxLength={300} />
      <Field name="territory" label="Territory" required maxLength={1000} />
      <Field name="journalNumber" label="Journal" required maxLength={60} />
      <Field name="craft" label="Craft" required pattern={CRAFT_PATTERN} hint="craft_…" />
      <Field name="registeredOn" label="Registered on" type="date" required />
      <Field name="validUntil" label="Valid until" type="date" required />
      <div>
        <Button type="submit" disabled={record.busy}>
          Record registration
        </Button>
      </div>
    </form>
  );
}
