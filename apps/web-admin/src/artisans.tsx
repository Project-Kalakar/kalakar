import { adminOperations, type AdminInput, type AdminOutput } from '@kalakar/contracts/admin';
import { Button, Field, Notice, Select } from '@kalakar/ui';
import './artisans.css';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { call, RequestError, type Session } from './api.js';
import { useForm, value } from './forms.js';
import { uuidV7 } from './ids.js';
import { FieldQueue, PrepareKit } from './field.js';
import { formatDateTime, labelOf, PanelResult, Reveal, usePanel } from './panel.js';

// Artisans (checklist 1.74), over DM-05 and decisions 0029, 0030, 0033, 0036 and 0042–0044.
type Applicant = AdminOutput<'artisanApplicants'>[number];
type Maker = AdminOutput<'artisans'>[number];
type View = AdminOutput<'artisan'>;
type Craft = AdminOutput<'artisanCrafts'>[number];
type Rate = AdminOutput<'payoutRates'>[number];
type Agreement = AdminOutput<'artisanAgreements'>[number];
type Terms = AdminInput<'recordPayoutRate'>['terms'];
type Status = View['status'];
type Purpose = AdminInput<'recordArtisanConsent'>['purpose'];
type Channel = AdminInput<'recordArtisanConsent'>['channel'];

const STATUSES: Readonly<Record<Status, string>> = {
  active: 'Active',
  paused: 'Paused',
  retired: 'Retired',
  suspended: 'Suspended',
};
const PURPOSES: Readonly<Record<Purpose, string>> = {
  platform_display: 'Public profile on the shop',
  press: 'Press and stories',
  likeness: 'Pictures that show them',
};
const CHANNELS: Readonly<Record<Channel, string>> = {
  field_paper: 'On paper, at a visit',
  whatsapp: 'By WhatsApp',
  admin_console: 'Told to staff, entered here',
};
const KINDS: Readonly<Record<Rate['changeKind'], string>> = {
  initial: 'First rate',
  increase: 'Increase',
  decrease: 'Decrease',
  correction: 'Correction',
};
const REASON_PATTERN = '[A-Z]+\\.[A-Z_]+';
const CRAFT_PATTERN = 'craft_[0-7][0-9A-HJKMNP-TV-Z]{25}';
/** A rate change waiting for its second person, by artisan and craft, across reloads. */
const PENDING = 'kalakar-payout-request';

const loadClusters = () => call('artisanClusters', null);

const DAY_MS = 86_400_000;
/** The oldest visit Artisan accepts (decision 0033). */
const OLDEST_VISIT_DAYS = 30;

/** A moment as a `datetime-local` value, in the browser's own time. */
function localInput(instant: number): string {
  const offset = new Date(instant).getTimezoneOffset() * 60_000;
  return new Date(instant - offset).toISOString().slice(0, 16);
}

/** One person's name and phone, read when asked (decision 0042); erased ones are said to be. */
function ContactReveal({
  read,
  stepUp,
}: {
  readonly read: () => Promise<{ readonly fullName: string | null; readonly phone: string | null }>;
  readonly stepUp: () => void;
}) {
  return (
    <Reveal
      label="Show name and phone"
      stepUp={stepUp}
      read={async () => {
        const { fullName, phone } = await read();
        if (fullName === null && phone === null) return null;
        return `${fullName ?? 'Name erased'} · ${phone ?? 'Phone erased'}`;
      }}
    />
  );
}

/** Today's date in India, which is what a rate's first day means. */
function todayInIndia(): string {
  return new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
}

/** Paise as rupees, grouped the Indian way. */
export function rupees(minor: string): string {
  const paise = BigInt(minor);
  const whole = new Intl.NumberFormat('en-IN').format(paise / 100n);
  const rest = paise % 100n;
  return '₹' + whole + (rest === 0n ? '' : '.' + rest.toString().padStart(2, '0'));
}

/** Rupees as typed, to paise; refused rather than rounded. */
export function paiseOf(text: string): string | null {
  const match = /^(\d{1,16})(?:\.(\d{1,2}))?$/.exec(text.trim());
  if (match === null) return null;
  const paise = BigInt(match[1] ?? '0') * 100n + BigInt((match[2] ?? '').padEnd(2, '0'));
  return paise > 0n ? paise.toString() : null;
}

export function ArtisansScreen({
  session,
  stepUp,
}: {
  readonly session: Session;
  readonly stepUp: () => void;
}) {
  const may = (permission: string) => session.permissions.includes(permission);
  const clusters = usePanel(loadClusters);
  const [view, setView] = useState<'waiting' | 'makers' | 'capture'>('waiting');
  const [capturing, setCapturing] = useState(false);
  const [chosen, setChosen] = useState<string>();
  const [open, setOpen] = useState<string>();
  // Bumped by any change, so that every list below is read again.
  const [revision, setRevision] = useState(0);
  const changed = useCallback(() => {
    setRevision((current) => current + 1);
  }, []);

  return (
    <section className="artisan-page" aria-labelledby="artisans-heading">
      <header>
        <span className="kicker">Makers and pieces</span>
        <h1 id="artisans-heading">Artisans</h1>
      </header>
      <PanelResult
        data={clusters.result}
        retry={clusters.reload}
        render={(list) => {
          if (list.length === 0) {
            return <Notice>No cluster has been set up, so there is nobody to show.</Notice>;
          }
          const clusterId = chosen ?? list[0]?.id ?? '';
          return (
            <>
              <div className="cluster-choice">
                <Select
                  label="Cluster"
                  value={clusterId}
                  onChange={(event) => {
                    setView('waiting');
                    setCapturing(false);
                    setChosen(event.target.value);
                    setOpen(undefined);
                  }}
                >
                  {list.map((cluster) => (
                    <option key={cluster.id} value={cluster.id}>
                      {cluster.name} ({cluster.code}) · {cluster.status}
                    </option>
                  ))}
                </Select>
              </div>
              <div className="cluster-work">
                {may('artisan.create') && (
                  <div className="cluster-offline">
                    <section
                      className="auth-panel grid content-start gap-3 p-5"
                      aria-label="Visits with no signal"
                    >
                      <h2 className="font-semibold">Visits with no signal</h2>
                      <PrepareKit clusterId={clusterId} />
                    </section>
                    <FieldQueue userRef={session.userRef} onSent={changed} />
                  </div>
                )}
                <div className="desk-tabs" role="group" aria-label="Artisans views">
                  <button
                    type="button"
                    aria-pressed={view === 'waiting'}
                    onClick={() => {
                      setOpen(undefined);
                      setView('waiting');
                    }}
                  >
                    Applicants waiting
                  </button>
                  <button
                    type="button"
                    aria-pressed={view === 'makers'}
                    onClick={() => {
                      setOpen(undefined);
                      setView('makers');
                    }}
                  >
                    Verified artisans
                  </button>
                  {may('artisan.create') && (
                    <button
                      type="button"
                      aria-pressed={view === 'capture'}
                      onClick={() => {
                        setOpen(undefined);
                        setCapturing(true);
                        setView('capture');
                      }}
                    >
                      Capture at a visit
                    </button>
                  )}
                </div>
                {may('artisan.create') && capturing && (
                  <div hidden={view !== 'capture'}>
                    <CaptureSection clusterId={clusterId} stepUp={stepUp} onCaptured={changed} />
                  </div>
                )}
                {view === 'waiting' && (
                  <ApplicantsSection
                    key={clusterId}
                    clusterId={clusterId}
                    revision={revision}
                    mayVerify={may('artisan.verify')}
                    mayReject={may('artisan.reject')}
                    mayRead={may('privacy.token.detokenize')}
                    stepUp={stepUp}
                    onDecided={changed}
                  />
                )}
                {view === 'makers' && (
                  <MakersSection
                    clusterId={clusterId}
                    revision={revision}
                    open={open}
                    onOpen={setOpen}
                  />
                )}
                {view === 'makers' && open !== undefined && (
                  <ArtisanSection
                    key={open}
                    clusterName={list.find((item) => item.id === clusterId)?.name ?? clusterId}
                    artisan={open}
                    revision={revision}
                    may={may}
                    stepUp={stepUp}
                    onChanged={changed}
                    onClose={() => {
                      setOpen(undefined);
                      document.getElementById('open-' + open)?.focus();
                    }}
                  />
                )}
              </div>
            </>
          );
        }}
      />
    </section>
  );
}

/**
 * An applicant captured at the visit by the person who saw the work (F-04, decisions 0033 and 0043).
 * The form's applicant ID is made once and sent again on a retry, so a dropped connection never makes
 * a second applicant; only a kept applicant starts a new form.
 */
function CaptureSection({
  clusterId,
  stepUp,
  onCaptured,
}: {
  readonly clusterId: string;
  readonly stepUp: () => void;
  readonly onCaptured: () => void;
}) {
  const [applicantId, setApplicantId] = useState(uuidV7);
  const [opened] = useState(Date.now);
  const [kept, setKept] = useState<string>();
  const capture = useForm(async (data) => {
    const visited = new Date(value(data, 'visitedAt'));
    const applicant = await call('captureApplicant', {
      applicantId,
      clusterId,
      craft: value(data, 'craft'),
      fullName: value(data, 'fullName'),
      phone: value(data, 'phone'),
      visitedAt: Number.isNaN(visited.getTime()) ? '' : visited.toISOString(),
      workObserved: data.get('workObserved') === 'yes',
    });
    setKept(`Applicant ${applicant.applicantId} is waiting for a second person's decision.`);
    setApplicantId(uuidV7());
    onCaptured();
  }, stepUp);
  return (
    <section className="auth-panel grid gap-4 p-5" aria-labelledby="capture-heading">
      <h2 id="capture-heading" className="font-semibold">
        Capture an applicant at the visit
      </h2>
      <p className="text-sm text-muted">
        Enter the applicant while you are with them, after seeing their work. You become the person
        who visited, so someone else decides. Sending again after a lost connection does not make a
        second applicant.
      </p>
      {kept !== undefined && <Notice>{kept}</Notice>}
      {capture.feedback !== undefined && <Notice error>{capture.feedback}</Notice>}
      <form
        key={applicantId}
        onSubmit={capture.submit}
        className="grid max-w-xl gap-3"
        aria-label="Capture an applicant"
      >
        <Field name="fullName" label="Full name" required maxLength={200} autoComplete="off" />
        <Field
          name="phone"
          label="Phone"
          type="tel"
          required
          maxLength={32}
          autoComplete="off"
          hint="A mobile number; +91 is assumed when no country is given"
        />
        <Field
          name="craft"
          label="Craft"
          required
          pattern={CRAFT_PATTERN}
          hint="The craft's reference, craft_…"
        />
        <Field
          name="visitedAt"
          label="Visited at"
          type="datetime-local"
          required
          defaultValue={localInput(opened)}
          min={localInput(opened - OLDEST_VISIT_DAYS * DAY_MS)}
          max={localInput(opened + 60_000)}
          hint={`Within the last ${String(OLDEST_VISIT_DAYS)} days`}
        />
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="workObserved" value="yes" required />I saw their work being
          made at this visit
        </label>
        <div>
          <Button type="submit" disabled={capture.busy}>
            Capture applicant
          </Button>
        </div>
      </form>
    </section>
  );
}

// Remount the previous disclosure alone. Its pending response can no longer become visible,
// even if the requests finish in reverse order. Leave unfinished decision forms intact.
function useSingleDisclosure() {
  const [state, setState] = useState<{ active?: string; cleared: ReadonlyMap<string, number> }>({
    cleared: new Map(),
  });
  return {
    keyFor: (id: string) => state.cleared.get(id) ?? 0,
    begin: (id: string) => {
      setState((previous) => {
        if (previous.active === id) return previous;
        const cleared = new Map(previous.cleared);
        if (previous.active !== undefined)
          cleared.set(previous.active, (cleared.get(previous.active) ?? 0) + 1);
        return { active: id, cleared };
      });
    },
  };
}

function ApplicantsSection({
  clusterId,
  revision,
  mayVerify,
  mayReject,
  mayRead,
  stepUp,
  onDecided,
}: {
  readonly clusterId: string;
  readonly revision: number;
  readonly mayVerify: boolean;
  readonly mayReject: boolean;
  readonly mayRead: boolean;
  readonly stepUp: () => void;
  readonly onDecided: () => void;
}) {
  const load = useCallback(
    () => call('artisanApplicants', { clusterId }),
    // The revision is what makes this a new read after a change.
    [clusterId, revision],
  );
  const applicants = usePanel(load);
  const contact = useSingleDisclosure();
  const [done, setDone] = useState<string>();
  return (
    <section className="grid min-w-0 gap-3" aria-labelledby="applicants-heading">
      <h2 id="applicants-heading" className="font-semibold">
        Applicants waiting for a decision
      </h2>
      <p className="text-sm text-muted">Someone other than the person who visited decides.</p>
      {done !== undefined && <Notice>{done}</Notice>}
      <PanelResult
        data={applicants.result}
        retry={applicants.reload}
        render={(list) =>
          list.length === 0 ? (
            <Notice>No applicant in this cluster is waiting for a decision.</Notice>
          ) : (
            <ul className="auth-panel applicant-rows">
              {list.map((applicant) => (
                <ApplicantItem
                  key={applicant.applicantId}
                  applicant={applicant}
                  contact={contact}
                  mayVerify={mayVerify}
                  mayReject={mayReject}
                  mayRead={mayRead}
                  stepUp={stepUp}
                  onDecided={(what) => {
                    setDone(what);
                    onDecided();
                  }}
                />
              ))}
            </ul>
          )
        }
      />
    </section>
  );
}

function ApplicantItem({
  applicant,
  contact,
  mayVerify,
  mayReject,
  mayRead,
  stepUp,
  onDecided,
}: {
  readonly applicant: Applicant;
  readonly contact: ReturnType<typeof useSingleDisclosure>;
  readonly mayVerify: boolean;
  readonly mayReject: boolean;
  readonly mayRead: boolean;
  readonly stepUp: () => void;
  readonly onDecided: (what: string) => void;
}) {
  const approve = useForm(async (data) => {
    const { artisan } = await call('approveApplicant', {
      applicantId: applicant.applicantId,
      village: value(data, 'village'),
    });
    onDecided(`Approved: ${artisan} is a verified artisan.`);
  }, stepUp);
  const reject = useForm(async (data) => {
    await call('rejectApplicant', {
      applicantId: applicant.applicantId,
      reasonCode: value(data, 'reasonCode'),
    });
    onDecided(`Rejected: ${applicant.applicantId}.`);
  }, stepUp);
  const feedback = approve.feedback ?? reject.feedback;
  const eligible = applicant.state === 'visited' && !applicant.visitedByCaller;
  return (
    <li>
      <dl>
        <div>
          <dt>Applicant</dt>
          <dd>{applicant.applicantId}</dd>
        </div>
        <div>
          <dt>State</dt>
          <dd>
            <span className="maker-state">{labelOf(applicant.state)}</span>
          </dd>
        </div>
        <div>
          <dt>Craft</dt>
          <dd>{applicant.craft ?? 'Not given'}</dd>
        </div>
        <div>
          <dt>Visited</dt>
          <dd>
            {applicant.visitedAt === null
              ? 'No visit recorded'
              : formatDateTime(applicant.visitedAt)}
          </dd>
        </div>
        {mayRead && (
          <div>
            <dt>Name and phone</dt>
            <dd>
              <ContactReveal
                key={contact.keyFor(applicant.applicantId)}
                stepUp={stepUp}
                read={() => {
                  contact.begin(applicant.applicantId);
                  return call('applicantContact', { applicantId: applicant.applicantId });
                }}
              />
            </dd>
          </div>
        )}
      </dl>
      {applicant.visitedByCaller && <p>You visited. Someone else must decide.</p>}
      {feedback !== undefined && <Notice error>{feedback}</Notice>}
      {eligible && (mayVerify || mayReject) && (
        <div className="applicant-actions">
          {mayVerify && (
            <form onSubmit={approve.submit} className="flex flex-wrap items-end gap-2">
              <Field name="village" label="Village" required maxLength={150} />
              <Button type="submit" disabled={approve.busy || reject.busy}>
                Approve as artisan
              </Button>
            </form>
          )}
          {mayReject && (
            <form onSubmit={reject.submit} className="flex flex-wrap items-end gap-2">
              <Field
                name="reasonCode"
                label="Reason for rejecting"
                pattern={REASON_PATTERN}
                hint="A reason code, such as AREA.REASON"
                required
              />
              <Button type="submit" variant="danger" disabled={approve.busy || reject.busy}>
                Reject applicant
              </Button>
            </form>
          )}
        </div>
      )}
    </li>
  );
}

function MakersSection({
  clusterId,
  revision,
  open,
  onOpen,
}: {
  readonly clusterId: string;
  readonly revision: number;
  readonly open: string | undefined;
  readonly onOpen: (artisan: string) => void;
}) {
  const load = useCallback(() => call('artisans', { clusterId }), [clusterId, revision]);
  const makers = usePanel(load);
  return (
    <section className="maker-roster grid min-w-0 gap-4" aria-labelledby="makers-heading">
      <h2 id="makers-heading" className="font-semibold">
        Verified artisans
      </h2>
      <PanelResult
        data={makers.result}
        retry={makers.reload}
        render={(list) =>
          list.length === 0 ? (
            <Notice>No verified artisan in this cluster yet.</Notice>
          ) : (
            <div className="auth-panel">
              <table aria-label="Verified artisans" className="w-full text-left text-sm">
                <thead>
                  <tr>
                    <th scope="col">Artisan</th>
                    <th scope="col">Status</th>
                    <th scope="col">Primary craft</th>
                    <th scope="col">Verified</th>
                    <th scope="col">
                      <span className="sr-only">Open</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {list.map((maker: Maker) => (
                    <tr key={maker.artisan}>
                      <td className="break-all font-mono text-xs">
                        <span aria-hidden="true">Artisan</span>
                        <code>{maker.artisan}</code>
                      </td>
                      <td>
                        <span aria-hidden="true">Status</span>
                        <div>
                          <span className="maker-state" data-state={maker.status}>
                            {STATUSES[maker.status]}
                          </span>
                          {maker.statusReasonCode !== null && <> · {maker.statusReasonCode}</>}
                        </div>
                      </td>
                      <td className="break-all font-mono text-xs">
                        <span aria-hidden="true">Primary craft</span>
                        <code>{maker.primaryCraft ?? '—'}</code>
                      </td>
                      <td>
                        <span aria-hidden="true">Verified</span>
                        <time dateTime={maker.verifiedAt}>{formatDateTime(maker.verifiedAt)}</time>
                      </td>
                      <td>
                        <Button
                          id={'open-' + maker.artisan}
                          aria-expanded={open === maker.artisan}
                          variant={open === maker.artisan ? 'primary' : 'secondary'}
                          aria-label={`Open ${maker.artisan}`}
                          onClick={() => {
                            onOpen(maker.artisan);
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
          )
        }
      />
    </section>
  );
}

interface Opened {
  readonly clusterName: string;
  readonly onClose: () => void;
  readonly artisan: string;
  readonly revision: number;
  readonly may: (permission: string) => boolean;
  readonly stepUp: () => void;
  readonly onChanged: () => void;
}

function ArtisanSection({
  artisan,
  clusterName,
  revision,
  may,
  stepUp,
  onChanged,
  onClose,
}: Opened) {
  const sections = [
    ...(may('artisan.consent.manage') ? ['Public profile'] : []),
    'Crafts',
    ...(may('artisan.consent.manage') ? ['Consents'] : []),
    ...(may('artisan.agreement.manage') ? ['Agreements'] : []),
    ...(may('payout.view') ? ['Payout rates'] : []),
  ];
  // Keep unfinished forms while moving around this record. Read agreements and rates only on demand.
  const [opened, setOpened] = useState<string[]>([]);
  const active = sections.find((name) => name === opened[0]) ?? sections[0];
  const used = (name: string) => active === name || opened.includes(name);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus();
  }, []);
  const loadView = useCallback(() => call('artisan', { artisan }), [artisan, revision]);
  const loadCrafts = useCallback(() => call('artisanCrafts', { artisan }), [artisan, revision]);
  const view = usePanel(loadView);
  const crafts = usePanel(loadCrafts);
  return (
    <section className="maker-detail" aria-labelledby="artisan-heading">
      <div className="maker-title">
        <div>
          <span className="kicker">Artisan · {clusterName}</span>
          <h2 ref={heading} tabIndex={-1} id="artisan-heading">
            {artisan}
          </h2>
        </div>
        <Button variant="secondary" onClick={onClose}>
          Close artisan
        </Button>
      </div>
      <PanelResult
        data={view.result}
        retry={view.reload}
        render={(current) => (
          <>
            <div className="maker-summary">
              <dl>
                <div>
                  <dt>Status</dt>
                  <dd>
                    <span className="maker-state" data-state={current.status}>
                      {STATUSES[current.status]}
                    </span>
                    {current.statusReasonCode !== null && <> · {current.statusReasonCode}</>}
                  </dd>
                </div>
                <div>
                  <dt>Verified</dt>
                  <dd>{formatDateTime(current.verifiedAt)}</dd>
                </div>
                <div>
                  <dt>Primary craft</dt>
                  <dd>
                    <code>{current.primaryCraft ?? '—'}</code>
                  </dd>
                </div>
                {may('privacy.token.detokenize') && (
                  <div>
                    <dt>Name and phone</dt>
                    <dd>
                      <ContactReveal
                        stepUp={stepUp}
                        read={() => call('artisanContact', { artisan: current.artisan })}
                      />
                    </dd>
                  </div>
                )}
              </dl>
              {may('artisan.status.edit') && (
                <StatusForm current={current} stepUp={stepUp} onChanged={onChanged} />
              )}
            </div>
            <div role="group" className="desk-tabs" aria-label="Artisan record">
              {sections.map((name) => (
                <button
                  key={name}
                  type="button"
                  aria-pressed={active === name}
                  onClick={() => {
                    setOpened((previous) => [name, ...previous.filter((value) => value !== name)]);
                  }}
                >
                  {name}
                </button>
              ))}
            </div>
            {may('artisan.consent.manage') && (
              <div hidden={active !== 'Public profile'}>
                <ProfilePanel current={current} stepUp={stepUp} onChanged={onChanged} />
              </div>
            )}
            <div hidden={active !== 'Crafts'}>
              <CraftsPanel
                artisan={artisan}
                crafts={crafts}
                mayEdit={may('artisan.create')}
                stepUp={stepUp}
                onChanged={onChanged}
              />
            </div>
            {may('artisan.consent.manage') && used('Consents') && (
              <div hidden={active !== 'Consents'}>
                <ConsentsPanel
                  artisan={artisan}
                  revision={revision}
                  stepUp={stepUp}
                  onChanged={onChanged}
                />
              </div>
            )}
            {may('artisan.agreement.manage') && used('Agreements') && (
              <div hidden={active !== 'Agreements'}>
                <AgreementsPanel
                  artisan={artisan}
                  revision={revision}
                  mayOpen={active === 'Agreements' && may('artisan.agreement.scan.view')}
                  stepUp={stepUp}
                  onChanged={onChanged}
                />
              </div>
            )}
            {may('payout.view') && used('Payout rates') && (
              <div hidden={active !== 'Payout rates'}>
                <PanelResult
                  data={crafts.result}
                  retry={crafts.reload}
                  render={(held) => (
                    <RatesPanel
                      artisan={artisan}
                      crafts={held}
                      revision={revision}
                      mayEdit={may('artisan.payout_rate.edit')}
                      mayListAgreements={may('artisan.agreement.manage')}
                      stepUp={stepUp}
                    />
                  )}
                />
              </div>
            )}
          </>
        )}
      />
    </section>
  );
}

function StatusForm({
  current,
  stepUp,
  onChanged,
}: {
  readonly current: View;
  readonly stepUp: () => void;
  readonly onChanged: () => void;
}) {
  const [done, setDone] = useState<string>();
  const form = useForm(async (data) => {
    const reason = value(data, 'statusReason').trim();
    const status = value(data, 'status') as Status;
    await call('setArtisanStatus', {
      artisan: current.artisan,
      status,
      reasonCode: reason === '' ? null : reason,
    });
    setDone(`Status is now ${STATUSES[status].toLowerCase()}.`);
    onChanged();
  }, stepUp);
  return (
    <details className="grid gap-3">
      <summary className="cursor-pointer text-sm font-semibold">Change status</summary>
      {done !== undefined && <Notice>{done}</Notice>}
      {form.feedback !== undefined && <Notice error>{form.feedback}</Notice>}
      <form onSubmit={form.submit} className="grid max-w-2xl gap-3 sm:grid-cols-3">
        <Select label="New status" name="status" defaultValue={current.status}>
          {Object.entries(STATUSES).map(([status, label]) => (
            <option key={status} value={status}>
              {label}
            </option>
          ))}
        </Select>
        <Field
          name="statusReason"
          label="Reason code for the status"
          pattern={REASON_PATTERN}
          hint="Needed for any status but active"
        />
        <Button type="submit" disabled={form.busy} className="self-end">
          Save status
        </Button>
      </form>
    </details>
  );
}

function ProfilePanel({
  current,
  stepUp,
  onChanged,
}: {
  readonly current: View;
  readonly stepUp: () => void;
  readonly onChanged: () => void;
}) {
  const profile = current.publicProfile;
  const [done, setDone] = useState<string>();
  const form = useForm(async (data) => {
    const text = (name: string) => {
      const typed = value(data, name).trim();
      return typed === '' ? null : typed;
    };
    await call('setArtisanProfile', {
      artisan: current.artisan,
      displayName: text('displayName'),
      village: text('publicVillage'),
      story: text('story'),
    });
    setDone('The public profile is saved.');
    onChanged();
  }, stepUp);
  return (
    <div className="grid gap-3">
      <h3 className="text-sm font-semibold">Public profile</h3>
      <p className="text-sm text-muted">
        What the shop shows, under the artisan’s consent to a public profile. Withdrawing that
        consent clears it. Leave out phone numbers, exact addresses and directions.
      </p>
      {profile.displayName === null ? (
        <Notice>No public profile is shown.</Notice>
      ) : (
        <dl className="grid max-w-2xl grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
          <dt className="font-semibold">Shown as</dt>
          <dd>{profile.displayName}</dd>
          <dt className="font-semibold">Village shown</dt>
          <dd>{profile.village ?? '—'}</dd>
          <dt className="font-semibold">Story</dt>
          <dd className="whitespace-pre-line">{profile.story ?? '—'}</dd>
        </dl>
      )}
      {done !== undefined && <Notice>{done}</Notice>}
      {form.feedback !== undefined && <Notice error>{form.feedback}</Notice>}
      <form
        key={JSON.stringify(profile)}
        onSubmit={form.submit}
        className="grid max-w-2xl gap-3 sm:grid-cols-2"
      >
        <Field
          name="displayName"
          label="Name shown on the shop"
          defaultValue={profile.displayName ?? ''}
        />
        <Field name="publicVillage" label="Village shown" defaultValue={profile.village ?? ''} />
        <TextArea name="story" label="Story" defaultValue={profile.story ?? ''} />
        <Button type="submit" disabled={form.busy} className="self-end">
          Save public profile
        </Button>
      </form>
    </div>
  );
}

function TextArea({
  name,
  label,
  defaultValue,
}: {
  readonly name: string;
  readonly label: string;
  readonly defaultValue: string;
}) {
  const id = useId();
  return (
    <div className="grid gap-1.5 sm:col-span-2">
      <label htmlFor={id} className="text-sm font-semibold">
        {label}
      </label>
      <textarea id={id} name={name} rows={4} defaultValue={defaultValue} />
    </div>
  );
}

function CraftsPanel({
  artisan,
  crafts,
  mayEdit,
  stepUp,
  onChanged,
}: {
  readonly artisan: string;
  readonly crafts: ReturnType<typeof usePanel<readonly Craft[]>>;
  readonly mayEdit: boolean;
  readonly stepUp: () => void;
  readonly onChanged: () => void;
}) {
  const [done, setDone] = useState<string>();
  const form = useForm(async (data) => {
    const years = value(data, 'years').trim();
    const saved = await call('setArtisanCraft', {
      artisan,
      craft: value(data, 'craft').trim(),
      yearsInCraft: years === '' ? null : Number(years),
      makePrimary: data.get('makePrimary') === 'on',
    });
    setDone(`${saved.craft} is saved${saved.isPrimary ? ' as the primary craft' : ''}.`);
    onChanged();
  }, stepUp);
  return (
    <div className="grid gap-3">
      <h3 className="text-sm font-semibold">Crafts</h3>
      <PanelResult
        data={crafts.result}
        retry={crafts.reload}
        render={(list) => (
          <ul className="grid gap-1 text-sm">
            {list.map((craft) => (
              <li key={craft.craft}>
                <span className="break-all font-mono text-xs">{craft.craft}</span>
                {craft.isPrimary && <> · primary</>}
                {craft.yearsInCraft !== null && <> · {craft.yearsInCraft} years</>}
                {craft.retiredAt !== null && <> · retired {formatDateTime(craft.retiredAt)}</>}
              </li>
            ))}
          </ul>
        )}
      />
      {done !== undefined && <Notice>{done}</Notice>}
      {mayEdit && (
        <>
          {form.feedback !== undefined && <Notice error>{form.feedback}</Notice>}
          <form onSubmit={form.submit} className="grid max-w-3xl gap-3 sm:grid-cols-4">
            <Field
              name="craft"
              label="Craft ID"
              pattern={CRAFT_PATTERN}
              required
              className="sm:col-span-2"
            />
            <Field name="years" label="Years in the craft" type="number" min={0} max={90} />
            <label className="flex items-center gap-2 self-end text-sm">
              <input type="checkbox" name="makePrimary" /> Make primary
            </label>
            <Button type="submit" disabled={form.busy}>
              Save craft
            </Button>
          </form>
        </>
      )}
    </div>
  );
}

function ConsentsPanel({
  artisan,
  revision,
  stepUp,
  onChanged,
}: {
  readonly artisan: string;
  readonly revision: number;
  readonly stepUp: () => void;
  readonly onChanged: () => void;
}) {
  const load = useCallback(() => call('artisanConsents', { artisan }), [artisan, revision]);
  const consents = usePanel(load);
  const [channel, setChannel] = useState<Channel>('admin_console');
  const [done, setDone] = useState<string>();
  const form = useForm(async (data) => {
    const evidence = value(data, 'evidence').trim();
    const reason = value(data, 'consentReason').trim();
    const at = value(data, 'occurredAt');
    const purpose = value(data, 'purpose') as Purpose;
    const decision = value(data, 'decision') as 'granted' | 'withdrawn';
    await call('recordArtisanConsent', {
      artisan,
      purpose,
      decision,
      locale: value(data, 'locale') as 'en-IN' | 'hi-IN',
      channel,
      ...(evidence === '' ? {} : { evidenceRef: evidence }),
      ...(reason === '' ? {} : { reasonCode: reason }),
      ...(at === '' ? {} : { occurredAt: new Date(at + '+05:30').toISOString() }),
    });
    setDone(`${PURPOSES[purpose]}: ${decision}.`);
    onChanged();
  }, stepUp);
  return (
    <div className="grid gap-3">
      <h3 className="text-sm font-semibold">Consents</h3>
      <p className="text-sm text-muted">
        As the privacy vault holds them. A grant is made under the notice in force in the language
        the artisan was shown; withdrawing is as easy as granting.
      </p>
      <PanelResult
        data={consents.result}
        retry={consents.reload}
        render={(list) =>
          list.length === 0 ? (
            <Notice>No consent has been recorded.</Notice>
          ) : (
            <ul className="grid gap-1 text-sm">
              {list.map((consent) => (
                <li key={consent.purpose}>
                  {PURPOSES[consent.purpose]} · {consent.decision} · notice version{' '}
                  {consent.noticeVersion} · {formatDateTime(consent.decidedAt)}
                </li>
              ))}
            </ul>
          )
        }
      />
      {done !== undefined && <Notice>{done}</Notice>}
      {form.feedback !== undefined && <Notice error>{form.feedback}</Notice>}
      <form onSubmit={form.submit} className="grid max-w-3xl gap-3 sm:grid-cols-3">
        <Select label="Consent to" name="purpose">
          {Object.entries(PURPOSES).map(([purpose, label]) => (
            <option key={purpose} value={purpose}>
              {label}
            </option>
          ))}
        </Select>
        <Select label="Decision" name="decision">
          <option value="granted">Granted</option>
          <option value="withdrawn">Withdrawn</option>
        </Select>
        <Select label="Language shown" name="locale">
          <option value="hi-IN">Hindi</option>
          <option value="en-IN">English</option>
        </Select>
        <Select
          label="How it was given"
          name="channel"
          value={channel}
          onChange={(event) => {
            setChannel(event.target.value as Channel);
          }}
        >
          {Object.entries(CHANNELS).map(([key, label]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </Select>
        <Field
          name="evidence"
          label="Evidence reference"
          hint={
            channel === 'field_paper'
              ? 'Where the scan of the paper is: needed for paper'
              : 'A message or call reference, if there is one'
          }
          required={channel === 'field_paper'}
        />
        <Field name="occurredAt" label="Decided at (IST)" type="datetime-local" hint="Empty: now" />
        <Field
          name="consentReason"
          label="Reason code for the consent"
          pattern={REASON_PATTERN}
          hint="If there is one"
        />
        <Button type="submit" disabled={form.busy} className="self-end">
          Record decision
        </Button>
      </form>
    </div>
  );
}

const LOCALES: Readonly<Record<Agreement['locale'], string>> = {
  'hi-IN': 'Hindi',
  'en-IN': 'English',
  'bn-IN': 'Bengali',
  'ta-IN': 'Tamil',
};
/** What a scan may be, and how large (decision 0044; Artisan checks it again). */
const SCAN_TYPES = ['application/pdf', 'image/jpeg', 'image/png'] as const;
const SCAN_MAX_BYTES = 20 * 1024 * 1024;

/** SHA-256 of a file, in the browser: the file itself is not sent. */
async function sha256Hex(file: File): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

function AgreementsPanel({
  artisan,
  revision,
  mayOpen,
  stepUp,
  onChanged,
}: {
  readonly artisan: string;
  readonly revision: number;
  readonly mayOpen: boolean;
  readonly stepUp: () => void;
  readonly onChanged: () => void;
}) {
  const load = useCallback(() => call('artisanAgreements', { artisan }), [artisan, revision]);
  const agreements = usePanel(load);
  const scan = useSingleDisclosure();
  return (
    <div className="grid gap-3">
      <h3 className="text-sm font-semibold">Agreements</h3>
      <PanelResult
        data={agreements.result}
        retry={agreements.reload}
        render={(list) =>
          list.length === 0 ? (
            <Notice>No agreement has been recorded.</Notice>
          ) : (
            <ul className="grid gap-2 text-sm">
              {list.map((agreement: Agreement) => (
                <li key={agreement.agreementId} className="grid gap-1">
                  <span>
                    Version {agreement.version} · {agreement.status} · {agreement.templateVersion} ·{' '}
                    {LOCALES[agreement.locale]} · {agreement.signedForm} · signed{' '}
                    {formatDateTime(agreement.signedAt)}
                  </span>
                  {mayOpen && (
                    <OpenScan
                      key={scan.keyFor(agreement.agreementId)}
                      onOpen={() => {
                        scan.begin(agreement.agreementId);
                      }}
                      artisan={artisan}
                      agreementId={agreement.agreementId}
                      version={agreement.version}
                      stepUp={stepUp}
                    />
                  )}
                </li>
              ))}
            </ul>
          )
        }
      />
      <RecordAgreement artisan={artisan} stepUp={stepUp} onChanged={onChanged} />
    </div>
  );
}

/**
 * A signed agreement (DM-05 §08, decision 0044). The hash is the rendered PDF's, the one that was
 * printed and signed, made here; that PDF is not sent. The scan goes straight to Artisan's private
 * bucket. The agreement's ID is kept until it is recorded, so sending again after a lost connection
 * records it once.
 */
function RecordAgreement({
  artisan,
  stepUp,
  onChanged,
}: {
  readonly artisan: string;
  readonly stepUp: () => void;
  readonly onChanged: () => void;
}) {
  const [agreementId, setAgreementId] = useState(uuidV7);
  const [opened] = useState(Date.now);
  const [done, setDone] = useState<string>();
  const record = useForm(async (data) => {
    const printed = data.get('printed');
    const scan = data.get('scan');
    if (!(printed instanceof File) || printed.size === 0 || printed.type !== 'application/pdf') {
      throw new Error('Choose the agreement as it was printed, a PDF.');
    }
    if (!(scan instanceof File) || scan.size === 0) throw new Error('Choose the signed scan.');
    const scanType = SCAN_TYPES.find((type) => type === scan.type);
    if (scanType === undefined) throw new Error('The scan must be a PDF, JPEG or PNG.');
    if (scan.size > SCAN_MAX_BYTES) throw new Error('The scan must be at most 20 MB.');
    const signed = new Date(value(data, 'signedAt'));
    const ticket = await call('prepareAgreementScan', {
      artisan,
      agreementId,
      contentType: scanType,
      bytes: scan.size,
    });
    const put = await fetch(ticket.uploadUrl, {
      method: 'PUT',
      headers: { 'content-type': scanType, 'if-none-match': '*' },
      body: scan,
    });
    // 412: this agreement's scan arrived before; Artisan checks it is the same size and type.
    if (!put.ok && put.status !== 412) throw new Error('Storage refused the scan. Try again.');
    const agreement = await call('recordAgreement', {
      artisan,
      agreementId,
      templateVersion: value(data, 'templateVersion').trim(),
      locale: value(data, 'locale') as Agreement['locale'],
      documentHash: await sha256Hex(printed),
      signedForm: value(data, 'signedForm') as Agreement['signedForm'],
      explainedVerbally: data.get('explainedVerbally') === 'yes',
      copiesLeftWithArtisan: Number(value(data, 'copies')),
      signedAt: Number.isNaN(signed.getTime()) ? '' : signed.toISOString(),
      scanBytes: scan.size,
      scanType,
    });
    setDone(`Agreement version ${String(agreement.version)} is recorded.`);
    setAgreementId(uuidV7());
    onChanged();
  }, stepUp);
  return (
    <details className="grid gap-3">
      <summary className="cursor-pointer text-sm font-semibold">Record a signed agreement</summary>
      {done !== undefined && <Notice>{done}</Notice>}
      {record.feedback !== undefined && <Notice error>{record.feedback}</Notice>}
      <form
        key={agreementId}
        onSubmit={record.submit}
        className="grid max-w-xl gap-3"
        aria-label="Record a signed agreement"
      >
        <Field
          name="templateVersion"
          label="Agreement version"
          required
          pattern="[A-Za-z0-9_.\-]{1,80}"
          hint="As printed on the agreement"
        />
        <Select name="locale" label="Language it was signed in" defaultValue="hi-IN">
          {Object.entries(LOCALES).map(([code, name]) => (
            <option key={code} value={code}>
              {name}
            </option>
          ))}
        </Select>
        <Select name="signedForm" label="Signed" defaultValue="paper">
          <option value="paper">On paper</option>
          <option value="digital">Digitally</option>
        </Select>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="explainedVerbally" value="yes" />
          Explained aloud to the artisan
        </label>
        <Field
          name="copies"
          label="Copies left with the artisan"
          type="number"
          min={1}
          max={9}
          defaultValue={2}
          required
        />
        <Field
          name="signedAt"
          label="Signed at"
          type="datetime-local"
          required
          defaultValue={localInput(opened)}
          max={localInput(opened + 60_000)}
        />
        <Field
          name="printed"
          label="The agreement as printed (PDF)"
          type="file"
          accept="application/pdf"
          required
          hint="Only its fingerprint is kept, to show later what was signed; the file is not sent"
        />
        <Field
          name="scan"
          label="The signed scan"
          type="file"
          accept={SCAN_TYPES.join(',')}
          required
          hint="A PDF, JPEG or PNG of at most 20 MB, kept privately"
        />
        <div>
          <Button type="submit" disabled={record.busy}>
            Record agreement
          </Button>
        </div>
      </form>
    </details>
  );
}

/** One scan, opened by a founder after step-up; each opening is in the audit trail (0044). */
function OpenScan({
  onOpen,
  artisan,
  agreementId,
  version,
  stepUp,
}: {
  readonly artisan: string;
  readonly agreementId: string;
  readonly onOpen: () => void;
  readonly version: number;
  readonly stepUp: () => void;
}) {
  const [link, setLink] = useState<AdminOutput<'openAgreementScan'>>();
  useEffect(() => {
    if (!link) return;
    const timer = window.setTimeout(
      () => {
        setLink(undefined);
      },
      Math.max(0, Date.parse(link.expiresAt) - Date.now()),
    );
    return () => {
      window.clearTimeout(timer);
    };
  }, [link]);
  const open = useForm(async () => {
    onOpen();
    const next = await call('openAgreementScan', { artisan, agreementId });
    if (Date.parse(next.expiresAt) <= Date.now())
      throw new RequestError(
        { status: 410, title: 'The link has already expired. Open the scan again.' },
        null,
      );
    setLink(next);
  }, stepUp);
  if (link !== undefined) {
    return (
      <a
        href={link.url}
        target="_blank"
        rel="noopener noreferrer"
        className="text-xs underline"
        onClick={(event) => {
          if (Date.parse(link.expiresAt) <= Date.now()) {
            event.preventDefault();
            setLink(undefined);
          }
        }}
      >
        Scan of version {version}: open it within a minute
      </a>
    );
  }
  return (
    <form onSubmit={open.submit} className="inline-flex flex-wrap items-center gap-2">
      <button
        type="submit"
        disabled={open.busy}
        className="text-xs font-semibold underline underline-offset-4"
      >
        Open scan of version {version}
      </button>
      {open.feedback !== undefined && (
        <span role="alert" className="text-xs text-refusal">
          {open.feedback}
        </span>
      )}
    </form>
  );
}

interface Waiting {
  readonly terms: Terms;
  readonly requestId: string;
}

function pendingKey(artisan: string, craft: string): string {
  return `${PENDING}:${artisan}:${craft}`;
}

function readPending(artisan: string, craft: string): Waiting | null {
  try {
    const kept = window.localStorage.getItem(pendingKey(artisan, craft));
    if (kept === null) return null;
    const candidate: unknown = JSON.parse(kept);
    if (
      !candidate ||
      typeof candidate !== 'object' ||
      !('requestId' in candidate) ||
      !('terms' in candidate)
    )
      return null;
    const parsed = adminOperations.recordPayoutRate.input.safeParse({
      terms: candidate.terms,
      approvalId: candidate.requestId,
    });
    if (
      !parsed.success ||
      parsed.data.approvalId === undefined ||
      parsed.data.terms.artisan !== artisan ||
      parsed.data.terms.craft !== craft
    )
      return null;
    return { terms: parsed.data.terms, requestId: parsed.data.approvalId };
  } catch {
    return null;
  }
}

function RatesPanel({
  artisan,
  crafts,
  revision,
  mayEdit,
  mayListAgreements,
  stepUp,
}: {
  readonly artisan: string;
  readonly crafts: readonly Craft[];
  readonly revision: number;
  readonly mayEdit: boolean;
  readonly mayListAgreements: boolean;
  readonly stepUp: () => void;
}) {
  const usable = crafts.filter((craft) => craft.retiredAt === null);
  const [picked, setPicked] = useState<string>();
  const craft = picked ?? usable.find((one) => one.isPrimary)?.craft ?? usable[0]?.craft;
  return (
    <div className="grid gap-3">
      <h3 className="text-sm font-semibold">Payout rates</h3>
      <p className="text-sm text-muted">
        What the artisan is paid for a piece of the craft. Lowering a rate, or ending one earlier
        than agreed, needs a second person’s approval.
      </p>
      {craft === undefined ? (
        <Notice>The artisan has no craft in practice.</Notice>
      ) : (
        <>
          <div className="max-w-md">
            <Select
              label="Rates for craft"
              value={craft}
              onChange={(event) => {
                setPicked(event.target.value);
              }}
            >
              {usable.map((one) => (
                <option key={one.craft} value={one.craft}>
                  {one.craft}
                  {one.isPrimary ? ' (primary)' : ''}
                </option>
              ))}
            </Select>
          </div>
          <CraftRates
            key={craft}
            artisan={artisan}
            craft={craft}
            revision={revision}
            mayEdit={mayEdit}
            mayListAgreements={mayListAgreements}
            stepUp={stepUp}
          />
        </>
      )}
    </div>
  );
}

function CraftRates({
  artisan,
  craft,
  revision,
  mayEdit,
  mayListAgreements,
  stepUp,
}: {
  readonly artisan: string;
  readonly craft: string;
  readonly revision: number;
  readonly mayEdit: boolean;
  readonly mayListAgreements: boolean;
  readonly stepUp: () => void;
}) {
  const [recorded, setRecorded] = useState(0);
  const load = useCallback(
    () => call('payoutRates', { artisan, craft }),
    [artisan, craft, revision, recorded],
  );
  const loadAgreements = useCallback(
    () =>
      mayListAgreements ? call('artisanAgreements', { artisan }) : Promise.resolve<Agreement[]>([]),
    [artisan, mayListAgreements, revision],
  );
  const rates = usePanel(load);
  const agreements = usePanel(loadAgreements);
  const [draft, setDraft] = useState<Terms | null>(null);
  const [waiting, setWaiting] = useState<Waiting | null>(() =>
    mayEdit ? readPending(artisan, craft) : null,
  );
  const [storageError, setStorageError] = useState(false);
  function keep(change: Waiting | null) {
    setWaiting(change);
    try {
      if (change) window.localStorage.setItem(pendingKey(artisan, craft), JSON.stringify(change));
      else window.localStorage.removeItem(pendingKey(artisan, craft));
      setStorageError(false);
    } catch {
      setStorageError(true);
    }
  }
  const [done, setDone] = useState<string>();
  const saved = (rate: Rate) => {
    setDone(
      `${KINDS[rate.changeKind]} recorded: ${rupees(rate.rate.minor)} from ${rate.effectiveFrom}.`,
    );
    setRecorded((current) => current + 1);
  };

  const record = useForm(async (data) => {
    const rate = paiseOf(value(data, 'rate'));
    const benchmarkText = value(data, 'benchmark').trim();
    const benchmark = benchmarkText === '' ? null : paiseOf(benchmarkText);
    if (rate === null) throw new Error('Enter the rate in whole rupees.');
    if (benchmark === null && benchmarkText !== '')
      throw new Error('Enter the benchmark in rupees.');
    const to = value(data, 'effectiveTo');
    const reason = value(data, 'rateReason').trim();
    const agreement = value(data, 'agreement');
    const terms: Terms = {
      artisan,
      craft,
      rateId: uuidV7(),
      rate: { minor: rate, currency: 'INR' },
      traderBenchmark: benchmark === null ? null : { minor: benchmark, currency: 'INR' },
      agreementId: agreement === '' ? null : agreement,
      effectiveFrom: value(data, 'effectiveFrom'),
      effectiveTo: to === '' ? null : to,
      reasonCode: reason === '' ? null : reason,
    };
    try {
      saved(await call('recordPayoutRate', { terms }));
      setDraft(null);
    } catch (error) {
      // A lower rate or an earlier end: the same terms go to a second person instead.
      if (
        error instanceof RequestError &&
        error.problem.code === 'ARTISAN.RATE_APPROVAL_REQUIRED'
      ) {
        setDraft(terms);
        return;
      }
      throw error;
    }
  }, stepUp);
  const request = useForm(async (data) => {
    if (draft === null) return;
    const { requestId } = await call('requestPayoutDecrease', {
      terms: draft,
      justification: value(data, 'justification'),
    });
    keep({ terms: draft, requestId });
    setDraft(null);
  }, stepUp);
  const apply = useForm(async () => {
    if (waiting === null) return;
    saved(await call('recordPayoutRate', { terms: waiting.terms, approvalId: waiting.requestId }));
    keep(null);
  }, stepUp);

  return (
    <div className="grid gap-3">
      <PanelResult
        data={rates.result}
        retry={rates.reload}
        render={(list) =>
          list.length === 0 ? (
            <Notice>No rate has been agreed for this craft.</Notice>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr>
                    <th scope="col">#</th>
                    <th scope="col">Change</th>
                    <th scope="col">Rate</th>
                    <th scope="col">Trader benchmark</th>
                    <th scope="col">In force</th>
                    <th scope="col">Reason</th>
                    <th scope="col">Approved by</th>
                  </tr>
                </thead>
                <tbody>
                  {list.map((rate) => (
                    <tr key={rate.rateId}>
                      <td>{rate.sequence}</td>
                      <td>{KINDS[rate.changeKind]}</td>
                      <td>{rupees(rate.rate.minor)}</td>
                      <td>
                        {rate.traderBenchmark === null ? '—' : rupees(rate.traderBenchmark.minor)}
                      </td>
                      <td>
                        {rate.effectiveFrom} to {rate.effectiveTo ?? 'open'}
                      </td>
                      <td>{rate.reasonCode ?? '—'}</td>
                      <td className="break-all font-mono text-xs">{rate.approvedBy ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        }
      />
      {done !== undefined && <Notice>{done}</Notice>}
      {storageError && (
        <Notice error>
          This browser could not update the saved rate request. Keep this view open and check
          Approvals and the rate history before trying again.
        </Notice>
      )}
      {mayEdit && waiting !== null && (
        <div className="grid justify-items-start gap-2">
          <Notice>
            {rupees(waiting.terms.rate.minor)} from {waiting.terms.effectiveFrom} is waiting for a
            second person to approve it in Approvals. Once they have, record it here.
          </Notice>
          {apply.feedback !== undefined && <Notice error>{apply.feedback}</Notice>}
          <form onSubmit={apply.submit} className="flex flex-wrap gap-2">
            <Button type="submit" disabled={apply.busy}>
              Record approved change
            </Button>
            <Button
              variant="secondary"
              disabled={apply.busy}
              onClick={() => {
                keep(null);
              }}
            >
              Forget this change
            </Button>
          </form>
        </div>
      )}
      {mayEdit && draft !== null && (
        <div className="grid gap-2">
          <Notice>
            {rupees(draft.rate.minor)} from {draft.effectiveFrom} lowers the rate or ends it
            earlier, so a second person must approve it first.
          </Notice>
          {request.feedback !== undefined && <Notice error>{request.feedback}</Notice>}
          <form onSubmit={request.submit} className="flex max-w-3xl flex-wrap items-end gap-2">
            <Field
              name="justification"
              label="Why the change"
              minLength={10}
              maxLength={500}
              required
            />
            <Button type="submit" disabled={request.busy}>
              Ask for approval
            </Button>
            <Button
              variant="secondary"
              onClick={() => {
                setDraft(null);
              }}
            >
              Cancel
            </Button>
          </form>
        </div>
      )}
      {mayEdit && draft === null && waiting === null && (
        <details className="grid gap-3">
          <summary className="cursor-pointer text-sm font-semibold">Record a rate</summary>
          {record.feedback !== undefined && <Notice error>{record.feedback}</Notice>}
          <form onSubmit={record.submit} className="grid max-w-3xl gap-3 sm:grid-cols-3">
            <Field name="rate" label="Rate (rupees)" type="number" min={1} step={1} required />
            <Field
              name="benchmark"
              label="Trader benchmark (rupees)"
              inputMode="decimal"
              hint="What a trader would pay, if known"
            />
            <Select label="Agreement" name="agreement" defaultValue="">
              <option value="">None</option>
              {agreements.result.kind === 'ready' &&
                agreements.result.data.map((agreement) => (
                  <option key={agreement.agreementId} value={agreement.agreementId}>
                    Version {agreement.version} ({agreement.status})
                  </option>
                ))}
            </Select>
            <Field
              name="effectiveFrom"
              label="In force from"
              type="date"
              required
              defaultValue={todayInIndia()}
            />
            <Field name="effectiveTo" label="In force until" type="date" hint="Empty: open" />
            <Field
              name="rateReason"
              label="Reason code for the rate"
              pattern={REASON_PATTERN}
              hint="Needed to lower a rate or end it early"
            />
            <Button type="submit" disabled={record.busy} className="self-end">
              Record rate
            </Button>
          </form>
        </details>
      )}
    </div>
  );
}
