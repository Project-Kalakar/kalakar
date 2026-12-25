import type { AdminInput, AdminOutput } from '@kalakar/contracts/admin';
import { Button, Field, Notice, Select } from '@kalakar/ui';
import { useCallback, useState } from 'react';
import { call, type Session } from './api.js';
import { useForm, value } from './forms.js';
import { uuidV7 } from './ids.js';
import { formatDateTime, labelOf, PanelResult, usePanel } from './panel.js';
import { Modal } from './shell.js';
import './provenance.css';

type Registration = AdminOutput<'giRegistrations'>[number];
type Claim = AdminOutput<'giClaims'>[number];
type RecordView = AdminOutput<'provenance'>;
interface Staff {
  readonly session: Session;
  readonly stepUp: () => void;
}
const CRAFT_PATTERN = 'craft_[0-7][0-9A-HJKMNP-TV-Z]{25}';

function typeLabel(type: string) {
  const spaced = type.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();
  return (spaced.charAt(0).toUpperCase() + spaced.slice(1)).replace(/^Gi /, 'GI ');
}
const indiaDay = new Intl.DateTimeFormat('sv-SE', {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  timeZone: 'Asia/Kolkata',
});
const displayDay = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: 'UTC',
});

function Id({ text }: { text: string }) {
  if (text.length <= 22) return <code>{text}</code>;
  return (
    <details className="pv-id">
      <summary title={text}>
        {text.slice(0, 7)}…{text.slice(-4)}
      </summary>
      <code>{text}</code>
    </details>
  );
}

export function ProvenanceScreen({ session, stepUp }: Staff) {
  const [selection, setSelection] = useState<{
    input: AdminInput<'provenance'>;
    version: number;
  }>();
  const lookup = useForm((data) => {
    const typed = value(data, 'query').trim();
    const input = typed.startsWith('piece_') ? { piece: typed } : { verificationRef: typed };
    setSelection((old) => ({ input, version: (old?.version ?? 0) + 1 }));
    return Promise.resolve();
  });
  return (
    <section className="pv-page" aria-labelledby="provenance-heading">
      <header>
        <div className="grid gap-2">
          <span className="kicker">Makers and pieces</span>
          <h1 id="provenance-heading">Provenance</h1>
        </div>
        <p>
          Each piece’s chain is append only. Entries are added by the actions that cause them.
          Nothing here can be edited.
        </p>
      </header>
      <form
        className="auth-panel pv-lookup"
        onSubmit={lookup.submit}
        onChange={() => {
          setSelection(undefined);
        }}
      >
        <Field
          label="Verification code or piece ID"
          name="query"
          required
          maxLength={40}
          pattern=".*\S.*"
          autoComplete="off"
          spellCheck={false}
        />
        <Button type="submit" disabled={lookup.busy}>
          Look up
        </Button>
        <p>Codes have 12 characters. O is read as 0, I and L as 1. Codes never use U.</p>
      </form>
      {selection && (
        <PieceRecord
          key={selection.version}
          input={selection.input}
          session={session}
          stepUp={stepUp}
          onChanged={() => {
            setSelection((old) =>
              old === selection ? { ...selection, version: selection.version + 1 } : old,
            );
          }}
        />
      )}
    </section>
  );
}

function PieceRecord({
  input,
  session,
  stepUp,
  onChanged,
}: Staff & { input: AdminInput<'provenance'>; onChanged: () => void }) {
  const load = useCallback(() => call('provenance', input), [input]);
  const record = usePanel(load);
  return (
    <PanelResult
      data={record.result}
      retry={record.reload}
      render={(view) => (
        <>
          <div className="pv-report">
            <div className="pv-summary">
              <section className="auth-panel" aria-label="Piece summary">
                <span className="kicker">Code</span>
                <strong aria-label="Verification reference">
                  {view.verificationRef.match(/.{4}/g)?.join('-')}
                </strong>
                <dl>
                  <dt>Piece</dt>
                  <dd>
                    <code>{view.piece}</code>
                  </dd>
                  <dt>Maker</dt>
                  <dd>
                    <code>{view.artisan}</code>
                  </dd>
                  <dt>Entries</dt>
                  <dd>{view.links.length}</dd>
                  <dt>Last checked</dt>
                  <dd>{formatDateTime(view.checkedAt)}</dd>
                  <dt>Minted</dt>
                  <dd>{formatDateTime(view.mintedAt)}</dd>
                </dl>
              </section>
              {view.brokenAt === null ? (
                <div className="pv-check" role="status">
                  <b aria-hidden>✓</b>
                  <div>
                    <strong>The chain verifies.</strong>
                    <p>
                      Every entry matches the record before it, from the first entry to the last.
                    </p>
                  </div>
                </div>
              ) : (
                <div className="pv-check" role="alert">
                  <b aria-hidden>!</b>
                  <div>
                    <strong>The chain does not verify at entry {view.brokenAt}.</strong>
                    <p>
                      Report this as a P1 incident. Ask operations to freeze the affected page and
                      preserve the record for engineering.
                    </p>
                  </div>
                </div>
              )}
              <p>
                Buyer verification path
                <br />
                <code>/verify/{view.verificationRef}</code>
              </p>
            </div>
            <section className="pv-history" aria-labelledby="entries-heading">
              <div>
                <h2 id="entries-heading">Chain of entries</h2>
                <small>oldest first · IST</small>
              </div>
              <ol className="auth-panel" aria-label={'Record of ' + view.piece}>
                {view.links.map((link) => (
                  <li key={link.seq} data-broken={view.brokenAt === link.seq}>
                    <span>{String(link.seq).padStart(2, '0')}</span>
                    <i aria-hidden />
                    <div>
                      <div>
                        <strong>{typeLabel(link.type)}</strong>
                        <time dateTime={link.occurredAt}>{formatDateTime(link.occurredAt)}</time>
                      </div>
                      {link.seq === view.brokenAt && <strong>Verification failed here</strong>}
                      <div className="pv-who">
                        <span>{link.confidence} · by</span> <Id text={link.actor} />
                      </div>
                      {link.onBehalfOf && (
                        <div className="pv-who">
                          On behalf of <Id text={link.onBehalfOf} />
                        </div>
                      )}
                      {link.reasonCode && <code>{link.reasonCode}</code>}
                      {link.asset && <code>{link.asset}</code>}
                      <small>
                        prev {link.previousPrefix ?? '—'} → {link.entryPrefix}
                      </small>
                    </div>
                  </li>
                ))}
              </ol>
            </section>
          </div>
          {view.giClaims.length > 0 && (
            <section className="grid gap-3">
              <h2>GI claim history</h2>
              <Claims
                list={view.giClaims}
                session={session}
                stepUp={stepUp}
                onChanged={onChanged}
              />
            </section>
          )}
          {session.permissions.includes('provenance.gi.claim') && (
            <ClaimActions view={view} stepUp={stepUp} onChanged={onChanged} />
          )}
        </>
      )}
    />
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

function ClaimActions({
  view,
  stepUp,
  onChanged,
}: {
  view: RecordView;
  stepUp: () => void;
  onChanged: () => void;
}) {
  const load = useCallback(
    async () => Promise.all([call('giCodes', null), call('giRegistrations', null)]),
    [],
  );
  const resources = usePanel(load);
  const { piece } = view;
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
  const [withdrawalId] = useState(uuidV7);
  const withdraw = useForm(async (data) => {
    await call('withdrawGiClaim', {
      withdrawalId,
      claim: value(data, 'claim'),
      reasonCode: value(data, 'reason'),
    });
    onChanged();
  }, stepUp);

  return (
    <PanelResult
      data={resources.result}
      retry={resources.reload}
      render={([codes, registrations]) => {
        const today = indiaDay.format(new Date(view.checkedAt));
        // Claim rows arrive in sequence order. A refusal permits a new submission.
        const latest = new Map(view.giClaims.map((row) => [row.registration, row]));
        const live = registrations.filter(
          (r) =>
            view.brokenAt === null &&
            r.craft === view.craft &&
            r.status === 'registered' &&
            r.registeredOn <= today &&
            r.validUntil >= today &&
            (!latest.has(r.registration) || latest.get(r.registration)?.decision === 'refused'),
        );
        const verified = [...latest.values()].filter((row) => row.decision === 'verified');
        if (live.length === 0 && verified.length === 0) return null;
        return (
          <div className="auth-panel pv-actions">
            <h2>GI actions</h2>
            {claim.feedback !== undefined && <Notice error>{claim.feedback}</Notice>}
            {withdraw.feedback !== undefined && <Notice error>{withdraw.feedback}</Notice>}
            {live.length > 0 && (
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
            {verified.length > 0 && (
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

export function GiScreen({ session, stepUp, now }: Staff & { now: number }) {
  const [tab, setTab] = useState<'registrations' | 'claims'>('registrations');
  const [revision, bump] = useState(0);
  const [confirmation, confirm] = useState('');
  const refresh = (message: string) => {
    confirm(message);
    bump((v) => v + 1);
  };
  return (
    <section className="pv-page" aria-labelledby="gi-heading">
      <header>
        <div className="grid gap-2">
          <span className="kicker">Makers and pieces · Geographical indications</span>
          <h1 id="gi-heading">GI registrations and claims</h1>
          {session.isSynthetic && <small>Synthetic session · Use only test records</small>}
        </div>
      </header>
      {confirmation && (
        <p className="pv-saved" role="status">
          {confirmation}
        </p>
      )}
      <Registry
        today={indiaDay.format(now)}
        key={revision}
        session={session}
        stepUp={stepUp}
        tab={tab}
        onSelect={(next) => {
          confirm('');
          setTab(next);
        }}
        onChanged={refresh}
      />
    </section>
  );
}

type GiTab = 'registrations' | 'claims';
function Registry({
  today,
  session,
  stepUp,
  tab,
  onSelect,
  onChanged,
}: Staff & {
  today: string;
  tab: GiTab;
  onSelect: (next: GiTab) => void;
  onChanged: (message: string) => void;
}) {
  const loadRegistrations = useCallback(() => call('giRegistrations', null), []);
  const registrations = usePanel(loadRegistrations);
  const loadClaims = useCallback(() => call('giClaims', null), []);
  const claims = usePanel(loadClaims);
  const mayEdit = session.permissions.includes('provenance.gi.registry.edit');
  const tabs = [
    ['registrations', 'Registrations', registrations.result],
    ['claims', 'Claims', claims.result],
  ] as const;
  return (
    <>
      <div className="desk-tabs" role="tablist" aria-label="GI views">
        {tabs.map(([key, label, result]) => (
          <button
            type="button"
            key={key}
            role="tab"
            id={'gi-tab-' + key}
            aria-controls={'gi-' + key}
            aria-selected={key === tab}
            tabIndex={key === tab ? 0 : -1}
            onClick={() => {
              onSelect(key);
            }}
            onKeyDown={(event) => {
              const next =
                event.key === 'Home'
                  ? 'registrations'
                  : event.key === 'End'
                    ? 'claims'
                    : ['ArrowLeft', 'ArrowRight'].includes(event.key)
                      ? key === 'claims'
                        ? 'registrations'
                        : 'claims'
                      : null;
              if (!next) return;
              event.preventDefault();
              onSelect(next);
              document.getElementById('gi-tab-' + next)?.focus();
            }}
          >
            {label}
            {result.kind === 'ready' && <span>{result.data.length}</span>}
          </button>
        ))}
      </div>
      <div
        role="tabpanel"
        id="gi-registrations"
        aria-labelledby="gi-tab-registrations"
        hidden={tab !== 'registrations'}
      >
        <div className="pv-tab">
          <PanelResult
            data={registrations.result}
            retry={registrations.reload}
            render={(list) => (
              <RegistrationList
                today={today}
                list={list}
                mayEdit={mayEdit}
                stepUp={stepUp}
                onChanged={() => {
                  onChanged('Registration updated.');
                }}
              />
            )}
          />
          {mayEdit && (
            <details className="auth-panel pv-new">
              <summary>Record a GI registration</summary>
              <RecordRegistration
                stepUp={stepUp}
                onChanged={() => {
                  onChanged('Registration recorded.');
                }}
              />
            </details>
          )}
        </div>
      </div>
      <div role="tabpanel" id="gi-claims" aria-labelledby="gi-tab-claims" hidden={tab !== 'claims'}>
        <PanelResult
          data={claims.result}
          retry={claims.reload}
          render={(list) =>
            list.length === 0 ? (
              <Notice>No GI claims yet.</Notice>
            ) : (
              <div className="pv-tab">
                <p>
                  The latest decision for each piece and registration is shown here. Look up the
                  piece in Provenance for its full history.
                </p>
                <Claims
                  list={list}
                  session={session}
                  stepUp={stepUp}
                  onChanged={() => {
                    onChanged('Decision recorded.');
                  }}
                  review
                />
              </div>
            )
          }
        />
      </div>
    </>
  );
}

function State({ value }: { value: string }) {
  return (
    <span className="gi-state" data-state={value}>
      {labelOf(value)}
    </span>
  );
}
function RegistrationList({
  today,
  list,
  mayEdit,
  stepUp,
  onChanged,
}: {
  today: string;
  list: readonly Registration[];
  mayEdit: boolean;
  stepUp: () => void;
  onChanged: () => void;
}) {
  const [selected, setSelected] = useState<Registration>();
  if (!list.length) return <Notice>No GI registration is recorded yet.</Notice>;
  return (
    <>
      <div className="gi-sheet">
        <table aria-label="GI registrations">
          <thead>
            <tr>
              {[
                'GI name',
                'Registration',
                'Protected scope',
                'Registered proprietor',
                'Territory',
                'Status',
                'Valid until',
              ].map((name) => (
                <th scope="col" key={name}>
                  {name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {list.map((row) => (
              <tr key={row.registration}>
                <td data-label="GI name">
                  <strong>{row.giName}</strong>
                  <details>
                    <summary>Details</summary>
                    <div className="gi-facts">
                      <p>
                        Application <code>{row.applicationNumber}</code>
                      </p>
                      <p>
                        Class {row.giClass} · {row.goodsDescription}
                      </p>
                      <p>
                        Journal <code>{row.journalNumber}</code>
                      </p>
                      <p>
                        Craft <code>{row.craft}</code>
                      </p>
                      <p>Registered on {displayDay.format(new Date(row.registeredOn))}</p>
                    </div>
                  </details>
                </td>
                <td data-label="Registration">
                  <code>{row.registrationNumber}</code>
                </td>
                <td data-label="Protected scope">{row.protectedScope}</td>
                <td data-label="Registered proprietor">{row.registeredProprietor}</td>
                <td data-label="Territory">{row.territory}</td>
                <td data-label="Status">
                  <div>
                    <State value={row.status} />
                    {row.status === 'registered' && row.validUntil < today && (
                      <small>Validity ended</small>
                    )}
                    {row.status === 'registered' && row.registeredOn > today && (
                      <small>Not yet in force</small>
                    )}
                    {mayEdit && row.status !== 'removed' && (
                      <button
                        className="gi-change"
                        type="button"
                        aria-label={'Change ' + row.registrationNumber}
                        onClick={() => {
                          setSelected(row);
                        }}
                      >
                        Change
                      </button>
                    )}
                  </div>
                </td>
                <td data-label="Valid until">
                  <time dateTime={row.validUntil}>
                    {displayDay.format(new Date(row.validUntil))}
                  </time>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {selected && (
        <ChangeRegistration
          registration={selected}
          stepUp={stepUp}
          onChanged={onChanged}
          close={() => {
            setSelected(undefined);
          }}
        />
      )}
      <p>
        Copy the wording from the registration certificate exactly. Lapsed and removed registrations
        cannot receive new claims.
      </p>
    </>
  );
}

function Claims({
  list,
  review = false,
  session,
  stepUp,
  onChanged,
}: Staff & { list: readonly Claim[]; review?: boolean; onChanged: () => void }) {
  const mayReview = review && session.permissions.includes('provenance.gi.verify');
  const [selected, setSelected] = useState<Claim>();
  const active =
    mayReview &&
    selected &&
    list.find(
      (c) =>
        c.claim === selected.claim && c.decision === 'claimed' && c.claimedBy !== session.userRef,
    );
  return (
    <>
      <div className="gi-sheet">
        <table aria-label={review ? 'GI claims' : 'GI claim history'}>
          <thead>
            <tr>
              {['Claim', 'Piece', 'GI', 'Claimed by', 'Evidence', 'Reviewed by', 'State'].map(
                (name) => (
                  <th key={name} scope="col">
                    {name}
                  </th>
                ),
              )}
            </tr>
          </thead>
          <tbody>
            {list.map((row) => {
              const own = row.claimedBy === session.userRef;
              const pending = row.decision === 'claimed';
              return (
                <tr key={row.claim} data-waiting={review && pending}>
                  <td data-label="Claim">
                    <div>
                      <Id text={row.claim} />
                      <small>{formatDateTime(row.occurredAt)}</small>
                    </div>
                  </td>
                  <td data-label="Piece">
                    <Id text={row.piece} />
                  </td>
                  <td data-label="GI">
                    <strong>{row.giName}</strong>
                  </td>
                  <td data-label={row.decision === 'withdrawn' ? 'Withdrawn by' : 'Claimed by'}>
                    <div>
                      {row.decision === 'withdrawn' && <small>Withdrawn by</small>}
                      <Id text={row.claimedBy} />
                      {own && <small>you</small>}
                    </div>
                  </td>
                  <td data-label="Evidence">
                    <code>{row.basis}</code>
                  </td>
                  <td data-label="Reviewed by">
                    <div>
                      {row.verifiedBy ? <Id text={row.verifiedBy} /> : '—'}
                      {row.decidedAt && <small>{formatDateTime(row.decidedAt)}</small>}
                    </div>
                  </td>
                  <td data-label="State">
                    <div className="gi-stage">
                      <State value={row.decision} />
                      {row.reasonCode && <code>{row.reasonCode}</code>}
                      {mayReview &&
                        pending &&
                        (own ? (
                          <small>Another person must decide.</small>
                        ) : (
                          <Button
                            variant="secondary"
                            onClick={() => {
                              setSelected(row);
                            }}
                          >
                            Review
                          </Button>
                        ))}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {active && (
        <Decide
          key={active.claim}
          claim={active}
          stepUp={stepUp}
          onChanged={onChanged}
          close={() => {
            setSelected(undefined);
          }}
        />
      )}
    </>
  );
}

function Decide({
  claim,
  stepUp,
  onChanged,
  close,
}: {
  claim: Claim;
  stepUp: () => void;
  onChanged: () => void;
  close: () => void;
}) {
  const load = useCallback(() => call('giCodes', null), []);
  const codes = usePanel(load);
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
    <Modal label="Claim review" className="pv-dialog" busy={decide.busy} onClose={close}>
      <div className="pv-actions">
        <h2>Review {claim.giName}</h2>
        <p>
          Piece <code>{claim.piece}</code>
        </p>
        <p>
          Claim <code>{claim.claim}</code> · {formatDateTime(claim.occurredAt)}
        </p>
        <p>
          Claimed by <code>{claim.claimedBy}</code> on the basis of <code>{claim.basis}</code>.
        </p>
        <PanelResult
          data={codes.result}
          retry={codes.reload}
          render={(choices) => (
            <form onSubmit={decide.submit} aria-label="Decide a GI claim" className="grid gap-3">
              {decide.feedback !== undefined && <Notice error>{decide.feedback}</Notice>}
              <Select
                label="Decision"
                disabled={decide.busy}
                value={refusing ? 'refused' : 'verified'}
                onChange={(e) => {
                  setRefusing(e.target.value === 'refused');
                }}
              >
                <option value="verified">Verify the maker’s entitlement</option>
                <option value="refused">Refuse</option>
              </Select>
              {refusing && (
                <CodeChoice
                  name="reason"
                  label="Refusal reason"
                  list={choices.refusals}
                  synthetic={choices.synthetic}
                />
              )}
              <div className="flex flex-wrap gap-2">
                {(!refusing || choices.refusals.length > 0) && (
                  <Button type="submit" disabled={decide.busy}>
                    {refusing ? 'Refuse the claim' : 'Verify the claim'}
                  </Button>
                )}
                <Button type="button" variant="secondary" disabled={decide.busy} onClick={close}>
                  Cancel
                </Button>
              </div>
            </form>
          )}
        />
      </div>
    </Modal>
  );
}
function ChangeRegistration({
  close,
  registration,
  stepUp,
  onChanged,
}: {
  readonly close: () => void;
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
    <Modal
      label={'Change ' + registration.registrationNumber}
      className="pv-dialog"
      busy={change.busy}
      onClose={close}
    >
      <div className="pv-actions">
        <h2>Change {registration.giName}</h2>
        <p>{registration.registrationNumber} · Removal is final.</p>
        <form
          onSubmit={change.submit}
          className="grid gap-3"
          aria-label={`Change ${registration.registrationNumber}`}
        >
          {change.feedback !== undefined && <Notice error>{change.feedback}</Notice>}
          <Select name="status" label="Status" defaultValue={registration.status}>
            <option value="registered">Registered</option>
            <option value="lapsed">Lapsed</option>
            <option value="removed">Removed</option>
          </Select>
          <Field
            name="journal"
            label="Journal"
            required
            defaultValue={registration.journalNumber}
          />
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
          <Button type="button" variant="secondary" disabled={change.busy} onClick={close}>
            Cancel
          </Button>
        </form>
      </div>
    </Modal>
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
      className="gi-fields"
      aria-label="Record a GI registration"
    >
      <p className="text-sm">
        Copy the Registry’s published facts exactly. Only the status, journal and validity date can
        change later.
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
