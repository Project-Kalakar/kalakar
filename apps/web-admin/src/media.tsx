import { adminOperations, type AdminInput, type AdminOutput } from '@kalakar/contracts/admin';
import { Button, Field, Notice, Select } from '@kalakar/ui';
import { useEffect, useRef, useState } from 'react';
import { call, errorMessage, type Session } from './api.js';
import { useForm, value } from './forms.js';
import { formatDateTime, PanelResult, usePanel } from './panel.js';

// Media (checklist 1.75): the intake rule, uploads and review, over DM-15 and decisions 0031, 0039.
type Asset = AdminOutput<'viewMediaAsset'>;
type Terms = AdminInput<'requestMediaIntake'>['terms'];
type Usage = AdminInput<'openMediaUpload'>['usage'];
type ReviewCode = Extract<
  AdminInput<'decideMediaAsset'>,
  { decision: 'reject' }
>['reasonCodes'][number];
type Profile = Terms['variantProfiles'][number]['profile'];

const USAGES: Readonly<Record<Usage, { label: string; subject: string }>> = {
  piece_primary: { label: 'Piece photograph (main)', subject: 'Piece ID' },
  work_in_progress: { label: 'Work in progress', subject: 'Piece ID' },
  banner: { label: 'Banner', subject: 'Banner ID' },
  artisan_portrait: { label: 'Artisan portrait', subject: 'Artisan ID' },
  condition_note: { label: 'Condition evidence', subject: 'Piece ID' },
  qc_finding: { label: 'Quality check evidence', subject: 'Piece ID' },
  delivery_receipt: { label: 'Delivery receipt', subject: 'Corporate order ID' },
  corporate_logo: { label: 'Corporate logo', subject: 'Hamper definition ID' },
  applicant_work: { label: "Applicant's work", subject: 'Applicant ID' },
  support_attachment: { label: 'Support attachment', subject: 'Ticket ID' },
};
const USAGE_KEYS = adminOperations.openMediaUpload.input.shape.usage.options;

/** What each reason means to the person who reads it. */
const REASONS: Readonly<Record<string, string>> = {
  'MEDIA.WRONG_SUBJECT': 'Not a picture of this subject',
  'MEDIA.UNCONSENTED_PERSON': 'Shows a person who has not consented',
  'MEDIA.LOCATION_VISIBLE': 'Shows where someone lives or works',
  'MEDIA.MISREPRESENTS_OBJECT': 'Misrepresents the piece',
  'MEDIA.RESOLUTION_BELOW_FLOOR': 'Too small',
  'MEDIA.BLURRED': 'Blurred',
  'MEDIA.BACKGROUND_INCONSISTENT': 'Background inconsistent',
  'MEDIA.COLOUR_CAST': 'Colour cast',
  'MEDIA.ASPECT_RATIO_OUT_OF_RANGE': 'Wrong shape',
  'MEDIA.UNSUPPORTED_FORMAT': 'Not a JPEG, PNG, HEIC or WebP picture, or animated',
  'MEDIA.CORRUPT_FILE': 'The file could not be read',
  'MEDIA.CONTENT_TYPE_MISMATCH': 'Not the kind of file it said it was',
  'MEDIA.SIZE_EXCEEDED': 'Too large',
  'MEDIA.METADATA_NOT_REMOVABLE': 'Its hidden data could not be removed',
  'MEDIA.REPLACED': 'Replaced',
  'MEDIA.TAKEDOWN': 'Taken down',
  'MEDIA.CONSENT_WITHDRAWN': 'Consent withdrawn',
};
const REVIEW_CODES: readonly ReviewCode[] = [
  'MEDIA.WRONG_SUBJECT',
  'MEDIA.UNCONSENTED_PERSON',
  'MEDIA.LOCATION_VISIBLE',
  'MEDIA.MISREPRESENTS_OBJECT',
  'MEDIA.RESOLUTION_BELOW_FLOOR',
  'MEDIA.BLURRED',
  'MEDIA.BACKGROUND_INCONSISTENT',
  'MEDIA.COLOUR_CAST',
  'MEDIA.ASPECT_RATIO_OUT_OF_RANGE',
];
const PROFILES: readonly Profile[] = ['tiny', 'thumb', 'card', 'detail', 'zoom', 'wide'];
const STATES: Readonly<Record<Asset['state'], string>> = {
  received: 'Received, being checked',
  sanitised: 'Made safe, being judged',
  rejected: 'Rejected',
  awaiting_review: 'Waiting for review',
  approved: 'Approved and published',
  filed: 'Filed as evidence',
  withdrawn: 'Withdrawn',
  erased: 'Erased',
};
const PICTURE_TYPES = ['image/jpeg', 'image/png', 'image/heic', 'image/webp'] as const;
const PROPOSAL = 'kalakar-media-proposal';

const reason = (code: string) => REASONS[code] ?? code;
const loadRule = () => call('mediaIntakeRule', null);
const loadQueue = () => call('mediaReviewQueue', null);
const loadMine = () => call('myMediaUploads', null);

/** A UUIDv7 made in the browser: the upload's ID, so that a retry is the same upload. */
function uuidV7(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  let time = Date.now();
  for (let i = 5; i >= 0; i--) {
    bytes[i] = time % 256;
    time = Math.floor(time / 256);
  }
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x70;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20),
  ].join('-');
}

/** Some browsers give a HEIC no type: it is read from the name instead. */
function pictureType(file: File): (typeof PICTURE_TYPES)[number] | null {
  const given = PICTURE_TYPES.find((type) => type === file.type);
  if (given !== undefined) return given;
  const extension = file.name.toLowerCase().split('.').pop() ?? '';
  if (extension === 'heic' || extension === 'heif') return 'image/heic';
  if (extension === 'jpg' || extension === 'jpeg') return 'image/jpeg';
  if (extension === 'png') return 'image/png';
  if (extension === 'webp') return 'image/webp';
  return null;
}

export function MediaScreen({
  session,
  stepUp,
}: {
  readonly session: Session;
  readonly stepUp: () => void;
}) {
  const may = (permission: string) => session.permissions.includes(permission);
  return (
    <section className="grid gap-5" aria-labelledby="media-heading">
      <h1 id="media-heading" className="text-2xl font-semibold">
        Pictures
      </h1>
      <RuleSection mayPropose={may('media.intake.approve')} stepUp={stepUp} />
      {may('media.upload') && <UploadSection />}
      {may('media.review') && <ReviewSection session={session} />}
      {may('media.withdraw') && <WithdrawSection />}
    </section>
  );
}

function RuleSection({
  mayPropose,
  stepUp,
}: {
  readonly mayPropose: boolean;
  readonly stepUp: () => void;
}) {
  const rule = usePanel(loadRule);
  const [proposal, setProposal] = useState<{ terms: Terms; requestId: string } | null>(() => {
    const kept = window.localStorage.getItem(PROPOSAL);
    return kept === null ? null : (JSON.parse(kept) as { terms: Terms; requestId: string });
  });
  const [published, setPublished] = useState<string>();
  const propose = useForm(async (data) => {
    const number = (name: string) => Number(value(data, name));
    const floor = value(data, 'resolution');
    const terms: Terms = {
      version: number('version'),
      sessionLifetimeSeconds: number('lifetime'),
      maxImageBytes: number('maxImageBytes'),
      maxDocumentBytes: number('maxDocumentBytes'),
      gates:
        floor === ''
          ? {}
          : {
              resolution: { threshold: Number(floor), detectorVersion: 'resolution.short_edge.v1' },
            },
      variantProfiles: PROFILES.filter((profile) => value(data, profile) !== '').map((profile) => ({
        profile,
        longEdgePx: number(profile),
      })),
    };
    const { requestId } = await call('requestMediaIntake', {
      terms,
      justification: value(data, 'justification'),
    });
    const kept = { terms, requestId };
    window.localStorage.setItem(PROPOSAL, JSON.stringify(kept));
    setProposal(kept);
    setPublished(undefined);
  }, stepUp);
  const publish = useForm(async () => {
    if (proposal === null) return;
    const result = await call('publishMediaIntake', {
      terms: proposal.terms,
      approvalId: proposal.requestId,
    });
    window.localStorage.removeItem(PROPOSAL);
    setProposal(null);
    setPublished(`Version ${String(result.version)} is in force.`);
    rule.reload();
  }, stepUp);

  return (
    <section className="auth-panel grid gap-4 p-5" aria-labelledby="rule-heading">
      <h2 id="rule-heading" className="font-semibold">
        Intake rule
      </h2>
      {published !== undefined && <Notice>{published}</Notice>}
      <PanelResult
        data={rule.result}
        retry={rule.reload}
        render={(current) =>
          current === null ? (
            <Notice>No rule is in force, so no upload can start.</Notice>
          ) : (
            <dl className="grid max-w-2xl grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
              <dt className="font-semibold">Version</dt>
              <dd>
                {current.terms.version}, in force since {formatDateTime(current.effectiveFrom)}
              </dd>
              <dt className="font-semibold">Upload link lives</dt>
              <dd>{Math.round(current.terms.sessionLifetimeSeconds / 60)} minutes</dd>
              <dt className="font-semibold">Largest picture</dt>
              <dd>{(current.terms.maxImageBytes / 1048576).toFixed(0)} MiB</dd>
              <dt className="font-semibold">Smallest short edge</dt>
              <dd>
                {current.terms.gates.resolution === undefined
                  ? 'Not checked: a reviewer judges it'
                  : `${String(current.terms.gates.resolution.threshold)} pixels`}
              </dd>
              <dt className="font-semibold">Sizes made</dt>
              <dd>
                {current.terms.variantProfiles
                  .map(({ profile, longEdgePx }) => `${profile} ${String(longEdgePx)} px`)
                  .join(', ')}
              </dd>
              <dt className="font-semibold">Made by</dt>
              <dd className="break-all font-mono text-xs">
                {current.requestedBy}, approved by {current.approvedBy}
              </dd>
            </dl>
          )
        }
      />
      {mayPropose && proposal !== null && (
        <div className="grid justify-items-start gap-2">
          <Notice>
            Version {proposal.terms.version} is waiting for a second person to approve it in
            Approvals. Once they have, publish it here.
          </Notice>
          {publish.feedback !== undefined && <Notice error>{publish.feedback}</Notice>}
          <form onSubmit={publish.submit} className="flex gap-2">
            <Button type="submit" disabled={publish.busy}>
              Publish approved version
            </Button>
            <Button
              variant="secondary"
              onClick={() => {
                window.localStorage.removeItem(PROPOSAL);
                setProposal(null);
              }}
            >
              Forget this proposal
            </Button>
          </form>
        </div>
      )}
      {mayPropose && proposal === null && rule.result.kind === 'ready' && (
        <details className="grid gap-3">
          <summary className="cursor-pointer text-sm font-semibold">
            Propose the next version
          </summary>
          {propose.feedback !== undefined && <Notice error>{propose.feedback}</Notice>}
          <ProposalForm
            current={rule.result.data?.terms ?? null}
            busy={propose.busy}
            submit={propose.submit}
          />
        </details>
      )}
    </section>
  );
}

function ProposalForm({
  current,
  busy,
  submit,
}: {
  readonly current: Terms | null;
  readonly busy: boolean;
  readonly submit: ReturnType<typeof useForm>['submit'];
}) {
  // Decision 0031's settings until a version exists; then the version in force.
  const edge = (profile: Profile) =>
    current === null
      ? { tiny: 96, thumb: 240, card: 640, detail: 1280, zoom: 2048, wide: '' }[profile]
      : (current.variantProfiles.find((entry) => entry.profile === profile)?.longEdgePx ?? '');
  return (
    <form onSubmit={submit} className="grid max-w-3xl gap-3 sm:grid-cols-3">
      <Field
        name="version"
        label="Version"
        type="number"
        readOnly
        value={(current?.version ?? 0) + 1}
      />
      <Field
        name="lifetime"
        label="Upload link lives (seconds)"
        type="number"
        min={1}
        required
        defaultValue={current?.sessionLifetimeSeconds ?? 1800}
      />
      <Field
        name="maxImageBytes"
        label="Largest picture (bytes)"
        type="number"
        min={1}
        required
        defaultValue={current?.maxImageBytes ?? 20971520}
      />
      <Field
        name="maxDocumentBytes"
        label="Largest document (bytes)"
        type="number"
        min={1}
        required
        defaultValue={current?.maxDocumentBytes ?? 10485760}
      />
      <Field
        name="resolution"
        label="Smallest short edge (pixels)"
        hint="Empty: not checked, a reviewer judges it"
        type="number"
        min={1}
        defaultValue={current === null ? 1080 : (current.gates.resolution?.threshold ?? '')}
      />
      {PROFILES.map((profile) => (
        <Field
          key={profile}
          name={profile}
          label={`Size ${profile} (long edge, pixels)`}
          type="number"
          min={1}
          defaultValue={edge(profile)}
        />
      ))}
      <Field
        name="justification"
        label="Why this version"
        minLength={10}
        maxLength={500}
        required
        className="sm:col-span-2"
      />
      <Button type="submit" disabled={busy} className="self-end">
        Request approval
      </Button>
    </form>
  );
}

function UploadSection() {
  const mine = usePanel(loadMine);
  // The console re-renders every second; the list's reload is reached through a ref, so that
  // following an upload is not restarted by each render.
  const reloadMine = useRef(mine.reload);
  reloadMine.current = mine.reload;
  const [usage, setUsage] = useState<Usage>('piece_primary');
  const [person, setPerson] = useState(false);
  const [sent, setSent] = useState<Asset | { assetRef: string; state: 'received' }>();
  const upload = useForm(async (data) => {
    const file = data.get('file');
    if (!(file instanceof File) || file.size === 0) throw new Error('Choose a picture.');
    const contentType = pictureType(file);
    if (contentType === null) throw new Error('Choose a JPEG, PNG, HEIC or WebP picture.');
    const uploadId = uuidV7();
    const ticket = await call('openMediaUpload', {
      uploadId,
      usage,
      subjectId: value(data, 'subjectId').trim(),
      depictsPerson: person || usage === 'artisan_portrait',
      ...(person || usage === 'artisan_portrait'
        ? { likenessPrincipalId: value(data, 'principalId').trim() }
        : {}),
      contentType,
      bytes: file.size,
    });
    if (ticket.upload === null) throw new Error('The upload link has expired. Try again.');
    const put = await fetch(ticket.upload.url, {
      method: 'PUT',
      headers: ticket.upload.headers,
      body: file,
    });
    if (!put.ok) throw new Error('Storage refused the picture. Try again.');
    const confirmed = await call('confirmMediaUpload', { uploadId });
    setSent({ assetRef: confirmed.assetRef, state: 'received' });
    mine.reload();
  });
  // Follows the upload until the pipeline has decided, a few seconds later.
  useEffect(() => {
    if (sent === undefined || (sent.state !== 'received' && sent.state !== 'sanitised')) return;
    const timer = window.setTimeout(() => {
      void call('viewMediaAsset', { assetRef: sent.assetRef })
        .then((asset) => {
          setSent(asset);
          if (asset.state !== 'received' && asset.state !== 'sanitised') reloadMine.current();
        })
        .catch(() => undefined);
    }, 3000);
    return () => {
      window.clearTimeout(timer);
    };
  }, [sent]);

  return (
    <section className="auth-panel grid gap-4 p-5" aria-labelledby="upload-heading">
      <h2 id="upload-heading" className="font-semibold">
        Upload a picture
      </h2>
      {upload.feedback !== undefined && <Notice error>{upload.feedback}</Notice>}
      {sent !== undefined && (
        <Notice>
          {sent.assetRef} · {STATES[sent.state]}
          {'rejection' in sent && sent.rejection !== null && (
            <> · {sent.rejection.reasonCodes.map(reason).join(', ')}</>
          )}
        </Notice>
      )}
      <form onSubmit={upload.submit} className="grid max-w-3xl gap-3 sm:grid-cols-2">
        <Select
          label="What it is"
          name="usage"
          value={usage}
          onChange={(event) => {
            setUsage(event.currentTarget.value as Usage);
          }}
        >
          {USAGE_KEYS.map((key) => (
            <option key={key} value={key} disabled={key === 'work_in_progress'}>
              {USAGES[key].label}
              {key === 'work_in_progress' ? ' (waits for a watermark)' : ''}
            </option>
          ))}
        </Select>
        <Field name="subjectId" label={USAGES[usage].subject} required />
        <label className="flex items-center gap-2 text-sm font-semibold sm:col-span-2">
          <input
            type="checkbox"
            checked={person || usage === 'artisan_portrait'}
            disabled={usage === 'artisan_portrait'}
            onChange={(event) => {
              setPerson(event.currentTarget.checked);
            }}
          />
          A person can be seen in it
        </label>
        {(person || usage === 'artisan_portrait') && (
          <Field
            name="principalId"
            label="Their privacy vault ID"
            hint="Approval waits for their likeness consent"
            required
          />
        )}
        <Field
          name="file"
          label="Picture"
          type="file"
          accept="image/jpeg,image/png,image/heic,image/webp,.heic,.heif"
          required
        />
        <Button type="submit" disabled={upload.busy} className="self-end">
          Upload
        </Button>
      </form>
      <h3 className="font-semibold">Your recent pictures</h3>
      <PanelResult
        data={mine.result}
        retry={mine.reload}
        render={(assets) =>
          assets.length === 0 ? (
            <p className="text-sm text-[#57665d]">You have not uploaded a picture yet.</p>
          ) : (
            <ul className="divide-y divide-[#e1e7df] text-sm">
              {assets.map((asset) => (
                <li key={asset.assetRef} className="flex flex-wrap gap-x-3 py-2">
                  <span className="font-mono text-xs">{asset.assetRef}</span>
                  <span>{USAGES[asset.usage].label}</span>
                  <span className="font-semibold">{STATES[asset.state]}</span>
                  {asset.rejection !== null && (
                    <span>{asset.rejection.reasonCodes.map(reason).join(', ')}</span>
                  )}
                </li>
              ))}
            </ul>
          )
        }
      />
    </section>
  );
}

function ReviewSection({ session }: { readonly session: Session }) {
  const queue = usePanel(loadQueue);
  return (
    <section className="auth-panel grid gap-4 p-5" aria-labelledby="review-heading">
      <div className="flex items-center justify-between gap-2">
        <h2 id="review-heading" className="font-semibold">
          Waiting for review
        </h2>
        <Button variant="secondary" onClick={queue.reload}>
          Refresh pictures
        </Button>
      </div>
      <PanelResult
        data={queue.result}
        retry={queue.reload}
        render={(assets) =>
          assets.length === 0 ? (
            <p className="text-sm text-[#57665d]">No picture is waiting for review.</p>
          ) : (
            <ul className="grid gap-5">
              {assets.map((asset) => (
                <ReviewCard
                  key={asset.assetRef}
                  asset={asset}
                  own={asset.uploadedBy === session.userRef}
                  done={queue.reload}
                />
              ))}
            </ul>
          )
        }
      />
    </section>
  );
}

function ReviewCard({
  asset,
  own,
  done,
}: {
  readonly asset: Asset;
  readonly own: boolean;
  readonly done: () => void;
}) {
  const [feedback, setFeedback] = useState<string>();
  const [busy, setBusy] = useState(false);
  const decide = (input: AdminInput<'decideMediaAsset'>) => {
    setBusy(true);
    setFeedback(undefined);
    void call('decideMediaAsset', input)
      .then(done)
      .catch((error: unknown) => {
        setFeedback(errorMessage(error));
      })
      .finally(() => {
        setBusy(false);
      });
  };
  const reject = useForm(async (data) => {
    const codes = REVIEW_CODES.filter((code) => data.get(code) !== null);
    if (codes.length === 0) throw new Error('Choose at least one reason.');
    decide({ assetRef: asset.assetRef, decision: 'reject', reasonCodes: codes });
    return Promise.resolve();
  });
  return (
    <li className="grid gap-3 border-b border-[#e1e7df] pb-5 md:grid-cols-[minmax(0,28rem)_1fr]">
      {asset.preview === null ? (
        <p className="text-sm">No preview</p>
      ) : (
        <img
          src={asset.preview.url}
          width={asset.preview.width}
          height={asset.preview.height}
          alt={`Picture ${asset.assetRef} waiting for review`}
          className="h-auto max-h-96 w-full rounded border border-[#dce1d8] object-contain"
        />
      )}
      <div className="grid content-start gap-2 text-sm">
        <p className="font-mono text-xs">{asset.assetRef}</p>
        <p>
          {USAGES[asset.usage].label} · for {asset.subjectId}
        </p>
        <p>
          Uploaded by <span className="font-mono text-xs">{asset.uploadedBy}</span>,{' '}
          {formatDateTime(asset.receivedAt)}
        </p>
        {asset.depictsPerson && <p>A person can be seen in it.</p>}
        {asset.arrivedWithLocation === true && (
          <p>It arrived with location data, which was removed. Check the picture itself.</p>
        )}
        <ul>
          {asset.gates.map(({ gate, outcome, measured, threshold }) => (
            <li key={gate}>
              {gate.replace('_', ' ')}:{' '}
              {outcome === 'not_configured'
                ? 'yours to judge'
                : `${outcome} (${String(measured)} against ${String(threshold)})`}
            </li>
          ))}
        </ul>
        {own ? (
          <Notice>You uploaded this picture, so someone else reviews it.</Notice>
        ) : (
          <>
            {(feedback ?? reject.feedback) !== undefined && (
              <Notice error>{feedback ?? reject.feedback}</Notice>
            )}
            <Button
              disabled={busy}
              onClick={() => {
                decide({ assetRef: asset.assetRef, decision: 'approve' });
              }}
            >
              Approve and publish
            </Button>
            <form onSubmit={reject.submit} className="grid gap-1">
              <fieldset className="grid gap-1">
                <legend className="font-semibold">Or reject it, because it is</legend>
                {REVIEW_CODES.map((code) => (
                  <label key={code} className="flex items-center gap-2">
                    <input type="checkbox" name={code} />
                    {reason(code)}
                  </label>
                ))}
              </fieldset>
              <Button type="submit" variant="danger" disabled={busy} className="justify-self-start">
                Reject
              </Button>
            </form>
          </>
        )}
      </div>
    </li>
  );
}

function WithdrawSection() {
  const [done, setDone] = useState<string>();
  const withdraw = useForm(async (data) => {
    const reasonCode = value(data, 'reasonCode');
    if (reasonCode !== 'MEDIA.REPLACED' && reasonCode !== 'MEDIA.TAKEDOWN') return;
    const asset = await call('withdrawMediaAsset', {
      assetRef: value(data, 'assetRef').trim(),
      reasonCode,
    });
    setDone(`${asset.assetRef} is withdrawn: ${reason(reasonCode)}.`);
  });
  return (
    <section className="auth-panel grid gap-4 p-5" aria-labelledby="withdraw-heading">
      <h2 id="withdraw-heading" className="font-semibold">
        Withdraw a published picture
      </h2>
      {done !== undefined && <Notice>{done}</Notice>}
      {withdraw.feedback !== undefined && <Notice error>{withdraw.feedback}</Notice>}
      <form onSubmit={withdraw.submit} className="grid max-w-2xl gap-3 sm:grid-cols-3">
        <Field name="assetRef" label="Picture (asset_…)" required />
        <Select label="Why" name="reasonCode" defaultValue="MEDIA.REPLACED">
          <option value="MEDIA.REPLACED">Replaced by a better one</option>
          <option value="MEDIA.TAKEDOWN">Taken down</option>
        </Select>
        <Button type="submit" variant="danger" disabled={withdraw.busy} className="self-end">
          Withdraw
        </Button>
      </form>
    </section>
  );
}
