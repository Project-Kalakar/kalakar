import { adminOperations, type AdminInput, type AdminOutput } from '@kalakar/contracts/admin';
import { Button, Field, Notice, Select } from '@kalakar/ui';
import { useEffect, useRef, useState, type SubmitEvent } from 'react';
import { call, errorMessage, RequestError } from './api.js';
import { value } from './forms.js';
import { uuidV7 } from './ids.js';

type Open = Extract<AdminInput<'videoUpload'>, { action: 'open' }>;
type Limits = NonNullable<AdminInput<'requestMediaIntake'>['terms']['video']>;
interface Transfer {
  file: File;
  open: Open;
  offset: number;
  number: number;
  opened: boolean;
  cancelling: boolean;
}
export function VideoUpload({ limits }: { readonly limits: Limits }) {
  const [usage, setUsage] = useState<Open['usage']>('piece_video');
  const [person, setPerson] = useState(false);
  const consent = person || usage === 'artisan_at_work';
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [progress, setProgress] = useState(0);
  const [phase, setPhase] = useState<
    'ready' | 'sending' | 'finishing' | 'cancelling' | 'retry' | 'cancelRetry'
  >('ready');
  const transfer = useRef<Transfer | null>(null);
  const flight = useRef<AbortController | null>(null);
  const form = useRef<HTMLFormElement>(null);
  useEffect(
    () => () => {
      flight.current?.abort();
      transfer.current = null;
    },
    [],
  );

  function finish(response: AdminOutput<'videoUpload'>) {
    if (response.uploadId !== transfer.current?.open.uploadId)
      throw new Error('The response belongs to another video. Check this transfer again.');
    if (response.state === 'open') return false;
    setMessage(
      response.state === 'received'
        ? `Received in private quarantine · ${response.assetRef}. The video is not published.`
        : response.state === 'cancelled'
          ? 'Upload cancelled.'
          : 'This session expired. Choose the video again.',
    );
    transfer.current = null;
    form.current?.reset();
    setUsage('piece_video');
    setPerson(false);
    setPhase('ready');
    return true;
  }

  async function resume(t: Transfer) {
    const controller = new AbortController();
    flight.current = controller;
    const { signal } = controller;
    const stopped = () => signal.aborted;
    const { uploadId } = t.open;
    setError('');
    setPhase('sending');
    try {
      if (!t.opened) {
        const opened = await call('videoUpload', t.open);
        if (stopped() || finish(opened)) return;
        t.opened = true;
      }
      while (t.offset < t.file.size && !t.cancelling) {
        const ticket = await call('videoUpload', {
          action: 'part',
          uploadId,
          partNumber: t.number,
        });
        if (stopped() || finish(ticket)) return;
        const part = ticket.part;
        if (
          part?.offset !== t.offset ||
          part.partNumber !== t.number ||
          part.offset + part.bytes > t.file.size
        )
          throw new Error('The part details have changed. Cancel and start again.');
        const sent = await fetch(part.url, {
          method: 'PUT',
          body: t.file.slice(part.offset, part.offset + part.bytes),
          credentials: 'omit',
          referrerPolicy: 'no-referrer',
          redirect: 'error',
          signal,
        });
        if (stopped()) return;
        if (!sent.ok) throw new Error('Storage refused this part. Retry the transfer.');
        t.offset += part.bytes;
        t.number++;
        setProgress(Math.floor((100 * t.offset) / t.file.size));
      }
      if (stopped()) return;
      setPhase(t.cancelling ? 'cancelling' : 'finishing');
      const status = await call('videoUpload', {
        action: t.cancelling ? 'abort' : 'complete',
        uploadId,
      });
      if (!stopped() && !finish(status)) throw new Error('The upload status is still pending.');
    } catch (cause) {
      if (stopped()) return;
      if (!t.opened && cause instanceof RequestError && cause.problem.status < 500) {
        transfer.current = null;
        setPhase('ready');
      } else setPhase(t.cancelling ? 'cancelRetry' : 'retry');
      setError(
        cause instanceof RequestError
          ? errorMessage(cause)
          : cause instanceof TypeError
            ? 'The connection was interrupted. Retry this step.'
            : cause instanceof Error
              ? cause.message
              : 'Could not check this transfer.',
      );
    }
  }
  function cancel() {
    const t = transfer.current;
    if (!t) return;
    if (!t.opened) {
      flight.current?.abort();
      transfer.current = null;
      setPhase('ready');
      setError('');
      setMessage('Stopped before sending the file. Any unused session will expire.');
      return;
    }
    flight.current?.abort();
    t.cancelling = true;
    void resume(t);
  }
  function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (transfer.current) return;
    setMessage('');
    setError('');
    const data = new FormData(event.currentTarget);
    const file = data.get('video');
    if (!(file instanceof File) || !file.size || file.size > limits.maxBytes) {
      setError('Choose a non-empty video within the approved size limit.');
      return;
    }
    const parsed = adminOperations.videoUpload.input.safeParse({
      action: 'open',
      uploadId: uuidV7(),
      usage,
      subjectId: value(data, 'subjectId').trim(),
      depictsPerson: consent,
      ...(consent && { likenessPrincipalId: value(data, 'principalId').trim() }),
      bytes: file.size,
      contentType: file.type,
    });
    if (!parsed.success || parsed.data.action !== 'open') {
      setError('Check the IDs and choose an MP4 or QuickTime video.');
      return;
    }
    const t = { file, open: parsed.data, offset: 0, number: 1, opened: false, cancelling: false };
    transfer.current = t;
    setProgress(0);
    void resume(t);
  }
  return (
    <section className="auth-panel grid gap-4 p-5" aria-labelledby="video-heading">
      <div className="grid gap-2">
        <span className="kicker">Test session · Private</span>
        <h2 id="video-heading" className="font-semibold">
          Upload a video
        </h2>
        <p className="text-sm">
          Use a synthetic clip only. Include at most one identifiable person. Leave out names,
          locations and other voices.
        </p>
        <p className="text-sm">
          MP4 or QuickTime · Up to {limits.maxBytes.toLocaleString('en-IN')} bytes and{' '}
          {limits.maxDurationMs / 1000} seconds · Short edge at least {limits.minShortEdgePx} px
        </p>
      </div>
      {message && <Notice>{message}</Notice>}
      {error && <Notice error>{error}</Notice>}
      <form ref={form} onSubmit={submit}>
        <fieldset
          className="grid min-w-0 max-w-3xl gap-3 sm:grid-cols-2"
          disabled={phase !== 'ready'}
        >
          <Select
            label="What it is"
            name="usage"
            value={usage}
            onChange={(e) => {
              setUsage(e.currentTarget.value as Open['usage']);
            }}
          >
            <option value="piece_video">Finished piece</option>
            <option value="artisan_at_work">Artisan at work</option>
            <option value="work_in_progress">Work in progress</option>
          </Select>
          <Field
            label={usage === 'artisan_at_work' ? 'Artisan ID' : 'Piece ID'}
            name="subjectId"
            required
          />
          <label className="flex items-center gap-2 text-sm font-semibold sm:col-span-2">
            <input
              type="checkbox"
              checked={consent}
              disabled={usage === 'artisan_at_work'}
              onChange={(e) => {
                setPerson(e.currentTarget.checked);
              }}
            />
            A person can be seen or heard
          </label>
          {consent && (
            <Field
              name="principalId"
              label="Their privacy vault ID"
              hint="Current likeness consent is required"
              required
            />
          )}
          <Field
            name="video"
            label="Video"
            type="file"
            accept="video/mp4,video/quicktime,.mp4,.mov"
            required
          />
          <Button type="submit" className="self-end">
            Upload video
          </Button>
        </fieldset>
      </form>
      {phase !== 'ready' && (
        <div className="grid gap-3">
          <p role="status">
            {phase === 'cancelling'
              ? 'Cancelling upload…'
              : phase === 'finishing'
                ? 'Checking receipt…'
                : `${String(progress)}% transferred`}
          </p>
          <progress aria-label="Video transferred" className="w-full" value={progress} max={100} />
          <div className="flex flex-wrap gap-3">
            {(phase === 'retry' || phase === 'cancelRetry') && (
              <Button
                onClick={() => {
                  if (transfer.current) void resume(transfer.current);
                }}
              >
                {phase === 'cancelRetry'
                  ? 'Retry cancellation'
                  : progress === 100
                    ? 'Check receipt'
                    : 'Retry transfer'}
              </Button>
            )}
            {(phase === 'sending' || phase === 'retry') && (
              <Button variant="secondary" onClick={cancel}>
                Cancel upload
              </Button>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
