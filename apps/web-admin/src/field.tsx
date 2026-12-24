import { adminOperations, type AdminOutput } from '@kalakar/contracts/admin';
import { sealFieldEntry, sealedFieldEntry, type SealedFieldEntry } from '@kalakar/contracts/field';
import { Button, Field, Notice } from '@kalakar/ui';
import { useEffect, useState } from 'react';
import { Wordmark } from './shell.js';
import './field.css';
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

const UNREADABLE =
  'This phone could not read the sealed queue. Leave the stored entries in place and ask for help before capturing or sending more.';
const UNSAVED = 'The phone could not save the change. Check the storage available and try again.';

/** Never overwrite an unreadable queue, even when only one entry has a problem. */
function readQueue(): readonly Queued[] | null {
  try {
    const text = localStorage.getItem(QUEUE);
    if (text === null) return [];
    const stored: unknown = JSON.parse(text);
    if (!Array.isArray(stored)) return null;
    const entries: Queued[] = [];
    const ids = new Set<string>();
    for (const item of stored as unknown[]) {
      if (typeof item !== 'object' || item === null) return null;
      if (
        Object.keys(item).some(
          (field) => !['applicantId', 'capturedAt', 'visitor', 'sealed'].includes(field),
        )
      )
        return null;
      const { applicantId, capturedAt, visitor, sealed } = item as Record<string, unknown>;
      const parsed = sealedFieldEntry.safeParse(sealed);
      if (
        !parsed.success ||
        applicantId !== parsed.data.applicantId ||
        ids.has(parsed.data.applicantId) ||
        typeof visitor !== 'string' ||
        visitor === '' ||
        typeof capturedAt !== 'string' ||
        !Number.isFinite(Date.parse(capturedAt))
      )
        return null;
      ids.add(parsed.data.applicantId);
      entries.push({
        applicantId: parsed.data.applicantId,
        capturedAt,
        visitor,
        sealed: parsed.data,
      });
    }
    return entries;
  } catch {
    return null;
  }
}

function requiredQueue(): readonly Queued[] {
  const entries = readQueue();
  if (!entries) throw new RequestError({ status: 409, title: UNREADABLE }, null);
  return entries;
}

function save(key: string, value: Kit | readonly Queued[]): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    throw new RequestError({ status: 507, title: UNSAVED }, null);
  }
}

// A tab can stay open longer than the preparation. A second tab may also replace it.
function sameKit(kit: Kit) {
  const live = storedKit();
  return (
    live !== null &&
    live.visitor === kit.visitor &&
    live.clusterId === kit.clusterId &&
    live.keyId === kit.keyId &&
    live.expiresAt === kit.expiresAt
  );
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
    save(KIT, fresh);
    setKit(fresh);
  });
  return (
    <form onSubmit={prepare.submit} className="grid gap-2" aria-label="Prepare for no signal">
      {kit !== null && (
        <p className="text-sm text-muted">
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
  const [kit, setKit] = useState(storedKit);
  useEffect(() => {
    if (!kit) return;
    let timer: number | undefined;
    function check() {
      if (!kit) return;
      window.clearTimeout(timer);
      if (!sameKit(kit)) {
        setKit(null);
        return;
      }
      // Thirty days is longer than a single browser timer permits.
      timer = window.setTimeout(
        check,
        Math.min(DAY_MS, Math.max(1, Date.parse(kit.expiresAt) - Date.now())),
      );
    }
    check();
    window.addEventListener('storage', check);
    window.addEventListener('focus', check);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('storage', check);
      window.removeEventListener('focus', check);
    };
  }, [kit]);
  const [opened] = useState(Date.now);
  const [waiting, setWaiting] = useState(readQueue);
  const count = waiting?.filter((item) => item.visitor === kit?.visitor).length ?? 0;
  const [kept, setKept] = useState<string>();
  const [form, setForm] = useState(0);
  const capture = useForm(async (data) => {
    setKept(undefined);
    if (kit === null || !sameKit(kit)) {
      setKit(null);
      return;
    }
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
    if (!sameKit(kit)) {
      setKit(null);
      return;
    }
    const entries = [
      ...requiredQueue(),
      { applicantId, capturedAt: new Date().toISOString(), visitor: kit.visitor, sealed },
    ];
    save(QUEUE, entries);
    setWaiting(entries);
    setKept('Kept on this phone, sealed. It will be sent when you are online and signed in.');
    setForm((current) => current + 1);
  });
  return (
    <div className="field-visit">
      <header>
        <Wordmark label="Capture" />
        <span>No signal</span>
      </header>
      <main>
        <h1 className="sr-only">Capture with no signal</h1>
        {kit === null ? (
          <Notice error>
            This phone’s preparation is missing, changed or expired. Prepare it in Artisans while
            online and signed in.
          </Notice>
        ) : waiting === null ? (
          <Notice error>{UNREADABLE}</Notice>
        ) : (
          <>
            <div>
              <span className="kicker">Visit · prepared until {formatDateTime(kit.expiresAt)}</span>
              <h2>{kit.clusterName}</h2>
            </div>
            <p className="field-count" role="status">
              {count === 1 ? '1 applicant is' : `${String(count)} applicants are`} waiting to be
              sent.
            </p>
            {kept !== undefined && <Notice>{kept}</Notice>}
            {capture.feedback !== undefined && <Notice error>{capture.feedback}</Notice>}
            <form
              key={form}
              onSubmit={capture.submit}
              className="grid gap-3"
              aria-label="Capture an applicant with no signal"
            >
              <Field
                name="fullName"
                label="Full name"
                required
                maxLength={200}
                autoComplete="off"
              />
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
                hint="Use the local time on this phone"
                type="datetime-local"
                required
                defaultValue={localInput(opened)}
                min={localInput(opened - 30 * DAY_MS)}
                max={localInput(opened + 60_000)}
              />
              <label className="field-attest">
                <input type="checkbox" name="workObserved" value="yes" required />I saw their work
                being made at this visit
              </label>
              <div>
                <Button type="submit" disabled={capture.busy}>
                  Keep applicant on this phone
                </Button>
              </div>
            </form>
            <p className="text-sm text-muted">
              Capture only while you are with the applicant. The phone seals the entry and cannot
              show it again. Someone else must decide.
            </p>
          </>
        )}
        <div>
          <Button variant="secondary" onClick={onBack}>
            Back to sign-in
          </Button>
        </div>
      </main>
    </div>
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
  const [entries, setEntries] = useState(readQueue);
  const [outcome, setOutcome] = useState<readonly string[]>([]);
  const mine = entries?.filter((entry) => entry.visitor === userRef) ?? [];
  const send = useForm(async () => {
    const said: string[] = [];
    let sent = 0;
    try {
      for (const entry of requiredQueue().filter((waiting) => waiting.visitor === userRef)) {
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
        save(
          QUEUE,
          requiredQueue().filter((waiting) => waiting.applicantId !== entry.applicantId),
        );
      }
    } finally {
      setEntries(readQueue());
      setOutcome([`${String(sent)} sent.`, ...said.map((line) => `Not kept: ${line}`)]);
      if (sent > 0) onSent();
    }
  });
  if (entries === null) return <Notice error>{UNREADABLE}</Notice>;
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
