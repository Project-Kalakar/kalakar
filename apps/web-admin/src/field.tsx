import { adminOperations, type AdminOutput } from '@kalakar/contracts/admin';
import { sealFieldEntry, sealedFieldEntry, type SealedFieldEntry } from '@kalakar/contracts/field';
import { Button, Field, Notice } from '@kalakar/ui';
import { useState } from 'react';
import { call, errorMessage, RequestError } from './api.js';
import { useForm, value } from './forms.js';
import { uuidV7 } from './ids.js';
import { formatDateTime } from './panel.js';

// Field intake with no signal (task 1.76, decisions 0043, 0053 and 0055). The phone keeps a kit
// (Artisan's public key, the cluster, who it is for) and a queue of sealed entries. It never keeps a
// name or a phone number: each applicant is sealed to Artisan's key the moment it is captured, and
// the phone cannot open it again.

type Kit = AdminOutput<'fieldKit'>;
interface Queued {
  readonly applicantId: string;
  readonly capturedAt: string;
  readonly visitor: string;
  readonly sealed: SealedFieldEntry;
}

const KIT = 'kalakar-field-kit';
const QUEUE = 'kalakar-field-queue';
const CRAFT_PATTERN = 'craft_[0-7][0-9A-HJKMNP-TV-Z]{25}';
const DAY_MS = 86_400_000;

function read(key: string): unknown {
  try {
    const text = localStorage.getItem(key);
    return text === null ? null : JSON.parse(text);
  } catch {
    return null;
  }
}

/** The phone's kit, if it has one that has not expired. */
export function storedKit(now = Date.now()): Kit | null {
  const kit = adminOperations.fieldKit.output.safeParse(read(KIT));
  return kit.success && Date.parse(kit.data.expiresAt) > now ? kit.data : null;
}

/** What the queue holds; anything else in its place is left alone and not sent. */
export function queued(): readonly Queued[] {
  const stored = read(QUEUE);
  if (!Array.isArray(stored)) return [];
  return stored.flatMap((item: unknown) => {
    if (typeof item !== 'object' || item === null) return [];
    const { applicantId, capturedAt, visitor, sealed } = item as Record<string, unknown>;
    const entry = sealedFieldEntry.safeParse(sealed);
    return typeof applicantId === 'string' &&
      typeof capturedAt === 'string' &&
      typeof visitor === 'string' &&
      entry.success
      ? [{ applicantId, capturedAt, visitor, sealed: entry.data }]
      : [];
  });
}

function saveQueue(entries: readonly Queued[]): void {
  localStorage.setItem(QUEUE, JSON.stringify(entries));
}

function localInput(instant: number): string {
  const offset = new Date(instant).getTimezoneOffset() * 60_000;
  return new Date(instant - offset).toISOString().slice(0, 16);
}

/** While online: makes this phone ready to capture applicants in one cluster with no signal. */
export function PrepareKit({ clusterId }: { readonly clusterId: string }) {
  const [kit, setKit] = useState(storedKit);
  const prepare = useForm(async () => {
    const fresh = await call('fieldKit', { clusterId });
    localStorage.setItem(KIT, JSON.stringify(fresh));
    setKit(fresh);
  });
  return (
    <form onSubmit={prepare.submit} className="grid gap-2" aria-label="Prepare for no signal">
      {kit !== null && (
        <p className="text-sm text-[#57665d]">
          This phone can capture applicants in {kit.clusterName} with no signal until{' '}
          {formatDateTime(kit.expiresAt)}.
        </p>
      )}
      {prepare.feedback !== undefined && <Notice error>{prepare.feedback}</Notice>}
      <div>
        <Button type="submit" variant="secondary" disabled={prepare.busy}>
          Prepare this phone for visits with no signal
        </Button>
      </div>
    </form>
  );
}

/**
 * With no signal: capture an applicant into the sealed queue. Opened from the sign-in page, or by
 * itself when the console cannot reach the server.
 */
export function FieldOffline({ onBack }: { readonly onBack: () => void }) {
  const [kit] = useState(storedKit);
  const [opened] = useState(Date.now);
  const [count, setCount] = useState(() => queued().length);
  const [kept, setKept] = useState<string>();
  const [form, setForm] = useState(0);
  const capture = useForm(async (data) => {
    if (kit === null)
      throw new Error('This phone has not been prepared for visits with no signal.');
    const visited = new Date(value(data, 'visitedAt'));
    if (Number.isNaN(visited.getTime())) throw new Error('Enter when you visited.');
    const applicantId = uuidV7();
    const sealed = await sealFieldEntry(kit.publicKey, {
      applicantId,
      clusterId: kit.clusterId,
      craft: value(data, 'craft').trim(),
      fullName: value(data, 'fullName').trim(),
      phone: value(data, 'phone').trim(),
      visitedAt: visited.toISOString(),
      workObserved: data.get('workObserved') === 'yes',
      visitor: kit.visitor,
    });
    const entries = [
      ...queued(),
      { applicantId, capturedAt: new Date().toISOString(), visitor: kit.visitor, sealed },
    ];
    saveQueue(entries);
    setCount(entries.length);
    setKept('Kept on this phone, sealed. It will be sent when you are online and signed in.');
    setForm((current) => current + 1);
  });
  return (
    <main className="mx-auto grid max-w-xl gap-4 p-5">
      <h1 className="text-2xl font-semibold">Capture with no signal</h1>
      {kit === null ? (
        <Notice error>
          This phone has not been prepared, or its preparation has expired. Prepare it in Artisans
          while online and signed in.
        </Notice>
      ) : (
        <>
          <p className="text-sm text-[#57665d]">
            {kit.clusterName}. Enter the applicant while you are with them, after seeing their work.
            The phone keeps it sealed: nobody can read it here, and you send it later.
          </p>
          <p className="text-sm font-semibold" role="status">
            {count === 1 ? '1 applicant is' : `${String(count)} applicants are`} waiting to be sent.
          </p>
          {kept !== undefined && <Notice>{kept}</Notice>}
          {capture.feedback !== undefined && <Notice error>{capture.feedback}</Notice>}
          <form
            key={form}
            onSubmit={capture.submit}
            className="grid gap-3"
            aria-label="Capture an applicant with no signal"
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
              min={localInput(opened - 30 * DAY_MS)}
              max={localInput(opened + 60_000)}
            />
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" name="workObserved" value="yes" required />I saw their work
              being made at this visit
            </label>
            <div>
              <Button type="submit" disabled={capture.busy}>
                Keep applicant on this phone
              </Button>
            </div>
          </form>
        </>
      )}
      <div>
        <Button variant="secondary" onClick={onBack}>
          Back to sign-in
        </Button>
      </div>
    </main>
  );
}

/**
 * Online and signed in: the applicants this phone captured with no signal, sent by the person who
 * captured them. A refusal is told without the applicant's details, which the phone does not have.
 */
export function FieldQueue({
  userRef,
  onSent,
}: {
  readonly userRef: string;
  readonly onSent: () => void;
}) {
  const [entries, setEntries] = useState(queued);
  const [outcome, setOutcome] = useState<readonly string[]>([]);
  const mine = entries.filter((entry) => entry.visitor === userRef);
  const send = useForm(async () => {
    const said: string[] = [];
    let sent = 0;
    for (const entry of queued().filter((waiting) => waiting.visitor === userRef)) {
      try {
        await call('captureSealedApplicant', entry.sealed);
        sent += 1;
      } catch (error) {
        // Only a refusal of the entry itself drops it. No connection, a session to renew, a
        // permission or a fault of ours: it stays, to be sent again.
        if (!(error instanceof RequestError) || ![409, 422].includes(error.problem.status))
          throw error;
        said.push(`Captured ${formatDateTime(entry.capturedAt)}: ${errorMessage(error)}`);
      }
      saveQueue(queued().filter((waiting) => waiting.applicantId !== entry.applicantId));
    }
    setEntries(queued());
    setOutcome([`${String(sent)} sent.`, ...said.map((line) => `Not kept: ${line}`)]);
    onSent();
  });
  if (mine.length === 0 && outcome.length === 0) return null;
  return (
    <section className="auth-panel grid gap-3 p-5" aria-labelledby="queue-heading">
      <h2 id="queue-heading" className="font-semibold">
        Captured with no signal
      </h2>
      {mine.length > 0 && (
        <p className="text-sm">
          {mine.length === 1 ? '1 applicant' : `${String(mine.length)} applicants`} captured on this
          phone {mine.length === 1 ? 'is' : 'are'} waiting to be sent.
        </p>
      )}
      {outcome.map((line) => (
        <Notice key={line} error={line.startsWith('Not kept')}>
          {line}
        </Notice>
      ))}
      {send.feedback !== undefined && <Notice error>{send.feedback}</Notice>}
      {mine.length > 0 && (
        <form onSubmit={send.submit}>
          <Button type="submit" disabled={send.busy}>
            Send them now
          </Button>
        </form>
      )}
    </section>
  );
}
