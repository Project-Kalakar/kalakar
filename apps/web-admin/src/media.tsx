import { adminOperations, type AdminInput, type AdminOutput } from '@kalakar/contracts/admin';
import { Button, Field, Notice, Select } from '@kalakar/ui';
import './media.css';
import { VideoUpload } from './video-upload.js';
import { useEffect, useState } from 'react';
import { call, errorMessage, type Session } from './api.js';
import { useForm, value } from './forms.js';
import { uuidV7 } from './ids.js';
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
  'MEDIA.WRONG_SUBJECT': 'Shows the wrong subject',
  'MEDIA.AUDIBLE_NAME': 'Someone’s name can be heard',
  'MEDIA.AUDIBLE_LOCATION': 'The sound reveals a location',
  'MEDIA.UNCONSENTED_VOICE': 'A voice lacks permission',
  'MEDIA.DURATION_EXCEEDED': 'Longer than the video rule allows',
  'MEDIA.UNCONSENTED_PERSON': 'Shows a person who has not consented',
  'MEDIA.LOCATION_VISIBLE': 'Shows where someone lives or works',
  'MEDIA.MISREPRESENTS_OBJECT': 'Misrepresents the piece',
  'MEDIA.RESOLUTION_BELOW_FLOOR': 'Too small',
  'MEDIA.BLURRED': 'Blurred',
  'MEDIA.BACKGROUND_INCONSISTENT': 'Background inconsistent',
  'MEDIA.COLOUR_CAST': 'Colour cast',
  'MEDIA.ASPECT_RATIO_OUT_OF_RANGE': 'Wrong shape',
  'MEDIA.UNSUPPORTED_FORMAT': 'Unsupported file format or animation',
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
const CLIP_CODES: readonly ReviewCode[] = [
  ...REVIEW_CODES,
  'MEDIA.AUDIBLE_NAME',
  'MEDIA.AUDIBLE_LOCATION',
  'MEDIA.UNCONSENTED_VOICE',
];
function videoMeasure(gate: string, value: number | null) {
  if (value === null) return 'unavailable';
  if (gate === 'duration') return String(value / 1000) + ' s';
  if (gate === 'resolution') return String(value) + ' px';
  return value.toLocaleString('en-IN') + ' bytes';
}
function purpose(asset: Asset) {
  if (asset.usage === 'piece_video') return 'Piece video';
  if (asset.usage === 'artisan_at_work') return 'Artisan at work';
  if (asset.video) return 'Work in progress video';
  return USAGES[asset.usage].label;
}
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

const withoutRule = () => Promise.resolve(null);
type View = 'video' | 'review' | 'upload' | 'mine' | 'published' | 'rules';

export function MediaScreen({
  session,
  stepUp,
  now,
}: {
  readonly session: Session;
  readonly stepUp: () => void;
  readonly now: number;
}) {
  const may = (permission: string) => session.permissions.includes(permission);
  const review = may('media.review');
  const upload = may('media.upload');
  const rules = may('media.intake.approve');
  const withdraw = may('media.withdraw');
  const canReadRule = review || upload || rules;
  const rule = usePanel(canReadRule ? loadRule : withoutRule);
  const video =
    upload && session.isSynthetic && rule.result.kind === 'ready'
      ? rule.result.data?.terms.video
      : undefined;
  const tabs: { key: View; label: string; allowed: boolean }[] = [
    { key: 'review', label: 'To review', allowed: review },
    { key: 'upload', label: 'Upload', allowed: upload },
    { key: 'video', label: 'Video', allowed: !!video },
    { key: 'mine', label: 'Your uploads', allowed: upload },
    { key: 'published', label: 'Published', allowed: withdraw },
    { key: 'rules', label: 'Picture rules', allowed: canReadRule },
  ];
  const visible = tabs.filter((tab) => tab.allowed);
  const [choice, setChoice] = useState<View>();
  const active = visible.find((tab) => tab.key === choice)?.key ?? visible[0]?.key;
  const current = rule.result.kind === 'ready' ? rule.result.data : undefined;
  return (
    <section className="picture-page" aria-labelledby="media-heading">
      <header>
        <div className="grid gap-2">
          <span className="kicker">Makers and pieces</span>
          <h1 id="media-heading">Pictures</h1>
        </div>
        {canReadRule && current !== undefined && (
          <p>
            {current === null ? (
              'No rule in force'
            ) : (
              <>
                Rules in force{' '}
                <span>
                  v{current.terms.version} · since {formatDateTime(current.effectiveFrom)}
                </span>
              </>
            )}
          </p>
        )}
      </header>
      <div className="desk-tabs" role="group" aria-label="Picture views">
        {visible.map(({ key, label }) => (
          <button
            key={key}
            type="button"
            aria-pressed={active === key}
            onClick={() => {
              setChoice(key);
            }}
          >
            {label}
          </button>
        ))}
      </div>
      {active === 'review' && <ReviewSection session={session} now={now} />}
      {upload && (active === 'upload' || (current !== null && current !== undefined)) && (
        <div hidden={active !== 'upload'}>
          <PanelResult
            data={rule.result}
            retry={rule.reload}
            render={(setting) =>
              setting === null ? (
                <Notice>No rule is in force, so no upload can start.</Notice>
              ) : (
                <UploadSection />
              )
            }
          />
        </div>
      )}
      {video && (
        <div hidden={active !== 'video'}>
          <VideoUpload limits={video} />
        </div>
      )}
      {active === 'mine' && <MyPictures />}
      {active === 'published' && <WithdrawSection />}
      {active === 'rules' && <RuleSection rule={rule} mayPropose={rules} stepUp={stepUp} />}
    </section>
  );
}

function readProposal(): { terms: Terms; requestId: string } | null {
  try {
    const kept = window.localStorage.getItem(PROPOSAL);
    if (kept === null) return null;
    const candidate: unknown = JSON.parse(kept);
    if (
      !candidate ||
      typeof candidate !== 'object' ||
      !('terms' in candidate) ||
      !('requestId' in candidate)
    )
      return null;
    const parsed = adminOperations.publishMediaIntake.input.safeParse({
      terms: candidate.terms,
      approvalId: candidate.requestId,
    });
    return parsed.success ? { terms: parsed.data.terms, requestId: parsed.data.approvalId } : null;
  } catch {
    return null;
  }
}

function RuleSection({
  rule,
  mayPropose,
  stepUp,
}: {
  readonly rule: ReturnType<typeof usePanel<AdminOutput<'mediaIntakeRule'>>>;
  readonly mayPropose: boolean;
  readonly stepUp: () => void;
}) {
  const [proposal, setProposal] = useState(() => (mayPropose ? readProposal() : null));
  const [storageError, setStorageError] = useState(false);
  function keep(proposalToKeep: ReturnType<typeof readProposal>) {
    setProposal(proposalToKeep);
    try {
      if (proposalToKeep) window.localStorage.setItem(PROPOSAL, JSON.stringify(proposalToKeep));
      else window.localStorage.removeItem(PROPOSAL);
      setStorageError(false);
    } catch {
      setStorageError(true);
    }
  }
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
    keep({ terms, requestId });
    setPublished(undefined);
  }, stepUp);
  const publish = useForm(async () => {
    if (proposal === null) return;
    const result = await call('publishMediaIntake', {
      terms: proposal.terms,
      approvalId: proposal.requestId,
    });
    keep(null);
    setPublished(`Version ${String(result.version)} is in force.`);
    rule.reload();
  }, stepUp);

  return (
    <section className="auth-panel grid gap-4 p-5" aria-labelledby="rule-heading">
      <h2 id="rule-heading" className="font-semibold">
        Intake rule
      </h2>
      {storageError && (
        <Notice error>
          This browser could not update its saved proposal. Keep this view open and check the
          current rule before retrying.
        </Notice>
      )}
      {published !== undefined && <Notice>{published}</Notice>}
      <PanelResult
        data={rule.result}
        retry={rule.reload}
        render={(current) =>
          current === null ? (
            <Notice>No rule is in force, so no upload can start.</Notice>
          ) : (
            <dl className="grid max-w-2xl grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-x-4 gap-y-1 text-sm">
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
                keep(null);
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
  const [checkError, setCheckError] = useState<string>();
  const [retry, setRetry] = useState(0);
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
    setCheckError(undefined);
    setSent({ assetRef: confirmed.assetRef, state: 'received' });
  });
  // Follows the upload until the pipeline has decided, a few seconds later.
  useEffect(() => {
    if (sent === undefined || (sent.state !== 'received' && sent.state !== 'sanitised')) return;
    let gone = false;
    const timer = window.setTimeout(() => {
      void call('viewMediaAsset', { assetRef: sent.assetRef })
        .then((asset) => {
          if (!gone) setSent(asset);
        })
        .catch((error: unknown) => {
          if (!gone) setCheckError(errorMessage(error));
        });
    }, 3000);
    return () => {
      gone = true;
      window.clearTimeout(timer);
    };
  }, [sent, retry]);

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
      {checkError !== undefined && (
        <div className="grid gap-2 justify-items-start">
          <Notice error>Could not check the picture. {checkError}</Notice>
          <Button
            variant="secondary"
            onClick={() => {
              setCheckError(undefined);
              setRetry((n) => n + 1);
            }}
          >
            Check again
          </Button>
        </div>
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
    </section>
  );
}

function MyPictures() {
  const mine = usePanel(loadMine);
  return (
    <section className="auth-panel grid gap-4 p-5" aria-labelledby="mine-pictures">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="mine-pictures" className="font-semibold">
          Your recent uploads
        </h2>
        <Button variant="secondary" onClick={mine.reload}>
          Refresh uploads
        </Button>
      </div>
      <PanelResult
        data={mine.result}
        retry={mine.reload}
        render={(assets) =>
          assets.length === 0 ? (
            <p className="text-sm text-muted">You have no uploads yet.</p>
          ) : (
            <ul className="divide-y divide-line text-sm">
              {assets.map((asset) => (
                <li key={asset.assetRef} className="flex flex-wrap gap-x-3 py-2">
                  <span className="font-mono text-xs">{asset.assetRef}</span>
                  <span>{purpose(asset)}</span>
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

function ReviewSection({ session, now }: { readonly session: Session; readonly now: number }) {
  const queue = usePanel(loadQueue);
  return (
    <section className="grid min-w-0 gap-3" aria-labelledby="review-heading">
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
            <p className="text-sm text-muted">Nothing is waiting for review.</p>
          ) : (
            <ul className="picture-grid">
              {assets.map((asset) => (
                <ReviewCard
                  key={asset.assetRef + (asset.preview?.expiresAt ?? '')}
                  now={now}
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
  now,
  asset,
  own,
  done,
}: {
  readonly now: number;
  readonly asset: Asset;
  readonly own: boolean;
  readonly done: () => void;
}) {
  const [loaded, setLoaded] = useState<string>();
  const [failed, setFailed] = useState<string>();
  const [rejecting, setRejecting] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const codesForReview = asset.video ? CLIP_CODES : REVIEW_CODES;
  const preview = asset.state === 'awaiting_review' ? asset.preview : null;
  const fresh = preview !== null && Date.parse(preview.expiresAt) > now;
  const played = fresh && loaded === preview.url && failed !== preview.url;
  const ready = played && (!asset.video || confirmed);
  const [feedback, setFeedback] = useState<string>();
  const [busy, setBusy] = useState(false);
  const decide = (input: AdminInput<'decideMediaAsset'>) => {
    if (own || busy || asset.state !== 'awaiting_review') return;
    if (input.decision === 'approve' && (!ready || Date.parse(preview.expiresAt) <= Date.now()))
      return;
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
    const codes = codesForReview.filter((code) => data.get(code) !== null);
    if (codes.length === 0) {
      setFeedback('Choose at least one reason.');
      return Promise.resolve();
    }
    decide({ assetRef: asset.assetRef, decision: 'reject', reasonCodes: codes });
    return Promise.resolve();
  });
  return (
    <li className="picture-card">
      <div className="picture-preview">
        {fresh && failed !== preview.url ? (
          asset.video ? (
            <video
              aria-label={'Private review for ' + purpose(asset)}
              controls
              playsInline
              preload="none"
              controlsList="nodownload noremoteplayback"
              disablePictureInPicture
              width={preview.width}
              height={preview.height}
              src={preview.url}
              onEnded={(e) => {
                const { played: ranges, duration, muted, volume } = e.currentTarget;
                if (
                  ranges.length === 1 &&
                  ranges.start(0) <= 0.05 &&
                  ranges.end(0) >= duration - 0.05 &&
                  (!asset.video?.hasAudio || (!muted && volume > 0))
                ) {
                  setLoaded(preview.url);
                  setFeedback(undefined);
                } else {
                  setLoaded(undefined);
                  setConfirmed(false);
                  setFeedback('Play the whole video from the start with sound on.');
                }
              }}
              onError={() => {
                setFailed(preview.url);
                setConfirmed(false);
              }}
            />
          ) : (
            <img
              src={preview.url}
              width={preview.width}
              height={preview.height}
              referrerPolicy="no-referrer"
              onLoad={() => {
                setLoaded(preview.url);
              }}
              onError={() => {
                setFailed(preview.url);
              }}
              alt={'Picture ' + asset.assetRef + ' waiting for review'}
            />
          )
        ) : (
          <p>
            {preview === null ? 'No preview' : fresh ? 'Preview could not load' : 'Preview expired'}
            . Refresh pictures before publishing.
          </p>
        )}
      </div>
      <div className="picture-content">
        <div className="picture-tags">
          <span>{purpose(asset)}</span>
          {asset.video && (
            <span>
              {asset.video.hasAudio ? 'With sound' : 'Silent'} ·{' '}
              {String((asset.video.durationMs ?? 0) / 1000)} s
            </span>
          )}
          {asset.depictsPerson && (
            <span>
              {asset.video ? 'A person can be seen or heard.' : 'A person can be seen in it.'}
            </span>
          )}
        </div>
        <dl>
          <dt>{asset.video ? 'Video' : 'Picture'}</dt>
          <dd>{asset.assetRef}</dd>
          <dt>Belongs to</dt>
          <dd>{asset.subjectId}</dd>
          <dt>Uploaded by</dt>
          <dd>{asset.uploadedBy}</dd>
          <dt>At (IST)</dt>
          <dd>{formatDateTime(asset.receivedAt)}</dd>
          <dt>Rule</dt>
          <dd>v{asset.ruleVersion}</dd>
        </dl>
        {asset.depictsPerson && <p>Likeness consent is checked when publishing.</p>}
        {asset.arrivedWithLocation === true && (
          <p>
            It arrived with location data, which was removed. Check the{' '}
            {asset.video ? 'recording' : 'picture'} itself.
          </p>
        )}
        <ul>
          {asset.gates.map(({ gate, outcome, measured, threshold }) => (
            <li key={gate}>
              {gate.replace('_', ' ')}:{' '}
              {outcome === 'not_configured'
                ? 'yours to judge'
                : asset.video
                  ? `${outcome} (${videoMeasure(gate, measured)}, ${gate === 'resolution' ? 'minimum' : 'maximum'} ${videoMeasure(gate, threshold)})`
                  : `${outcome} (${String(measured)} against ${String(threshold)})`}
            </li>
          ))}
        </ul>
        {asset.state !== 'awaiting_review' ? (
          <Notice>Refresh pictures to see the current queue.</Notice>
        ) : own ? (
          <Notice>
            You uploaded this {asset.video ? 'video' : 'picture'}, so someone else reviews it.
          </Notice>
        ) : (
          <>
            {(feedback ?? reject.feedback) !== undefined && (
              <Notice error>{feedback ?? reject.feedback}</Notice>
            )}
            {asset.video && !rejecting && fresh && failed !== preview.url && (
              <div className="clip-check">
                <strong>Review the full recording</strong>
                <p>
                  Watch from the start{asset.video.hasAudio ? ' with sound on' : ''}. Reject the
                  video if it reveals a name or location, or if anyone seen or heard lacks
                  permission.
                </p>
                <label>
                  <input
                    type="checkbox"
                    disabled={!played || busy}
                    checked={confirmed}
                    onChange={(e) => {
                      setConfirmed(e.target.checked);
                    }}
                  />
                  <span>
                    {asset.video.hasAudio
                      ? 'I checked the picture and sound, including permission for every voice.'
                      : 'I checked the picture and confirmed the recording is silent.'}
                  </span>
                </label>
              </div>
            )}
            {!rejecting ? (
              <div className="picture-actions">
                <Button
                  disabled={busy || !ready}
                  onClick={() => {
                    decide({
                      assetRef: asset.assetRef,
                      decision: 'approve',
                      ...(asset.video && { audioReviewed: true as const }),
                    });
                  }}
                >
                  Approve and publish
                </Button>
                <Button
                  variant="danger"
                  disabled={busy}
                  onClick={() => {
                    setFeedback(undefined);
                    setRejecting(true);
                  }}
                >
                  Reject
                </Button>
              </div>
            ) : (
              <form onSubmit={reject.submit} className="grid gap-1">
                <fieldset className="grid gap-1">
                  <legend className="font-semibold">Or reject it, because it is</legend>
                  {codesForReview.map((code) => (
                    <label key={code} className="flex items-center gap-2">
                      <input type="checkbox" name={code} />
                      {reason(code)}
                    </label>
                  ))}
                </fieldset>
                <Button
                  type="submit"
                  variant="danger"
                  disabled={busy}
                  className="justify-self-start"
                >
                  Confirm rejection
                </Button>
                <Button
                  variant="secondary"
                  disabled={busy}
                  onClick={() => {
                    setFeedback(undefined);
                    setRejecting(false);
                  }}
                >
                  Cancel
                </Button>
              </form>
            )}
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
