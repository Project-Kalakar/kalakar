import type { AdminInput, AdminOutput } from '@kalakar/contracts/admin';
import { Button, Field, Notice, Select } from '@kalakar/ui';
import './rights.css';
import { useState } from 'react';
import { call, type Session } from './api.js';
import { useForm, value } from './forms.js';
import { formatDateTime, labelOf, PanelResult, usePanel } from './panel.js';
import { ReasonField } from './staff.js';

type RightsRequest = AdminOutput<'rightsRequests'>[number];
type RightsAction = AdminInput<'actOnRights'>;
const open = () => call('rightsRequests', null);

function dateOf(data: FormData, name: string): string {
  return new Date(value(data, name) + '+05:30').toISOString();
}

const stages = [
  'received',
  'scope_assessed',
  'awaiting_approval',
  'executing',
  'completed',
  'rejected',
  'withdrawn',
  'failed',
] as const;

function dueStatus(item: RightsRequest, now: number) {
  const left = Date.parse(item.dueAt) - now;
  if (left <= 0) return 'Overdue';
  if (left <= 7 * 86400000) return 'Due within a week';
  return undefined;
}

export function RightsScreen({
  now,
  session,
  stepUp,
}: {
  readonly now: number;
  readonly session: Session;
  readonly stepUp: () => void;
}) {
  const queue = usePanel(open);
  const [revision, setRevision] = useState(0);
  const [receipt, setReceipt] = useState<AdminOutput<'lodgeRights'>>();
  const lodge = useForm(async (data) => {
    setReceipt(undefined);
    const subjectType = value(data, 'subjectType');
    const requestType = value(data, 'requestType');
    if (subjectType !== 'buyer' && subjectType !== 'staff' && subjectType !== 'artisan') return;
    if (
      requestType !== 'access_export' &&
      requestType !== 'correction' &&
      requestType !== 'erasure'
    )
      return;
    const placed = await call('lodgeRights', {
      subject: { type: subjectType, ref: value(data, 'subjectRef') },
      receivedAt: dateOf(data, 'receivedAt'),
      dueAt: dateOf(data, 'dueAt'),
      type: requestType,
    });
    setReceipt(placed);
    setRevision((n) => n + 1);
    queue.reload();
  }, stepUp);
  return (
    <section className="rights-page" aria-labelledby="rights-heading">
      <header>
        <div className="grid gap-2">
          <span className="kicker">People and safety · privacy</span>
          <h1 id="rights-heading">Rights requests</h1>
        </div>
        <p>
          A person can ask for a copy of their data, a correction, or an erasure. An erasure needs a
          second person’s approval.
        </p>
      </header>
      <div className="rights-columns">
        <section className="auth-panel grid min-w-0 gap-4 p-5" aria-labelledby="lodge-heading">
          <h2 id="lodge-heading" className="font-semibold">
            Lodge a request
          </h2>
          {receipt !== undefined && (
            <Notice>
              <p>Request {receipt.requestRef} lodged.</p>
              {receipt.alsoHeldAs.length > 0 && (
                <div className="mt-2">
                  <p>Linked subjects that need their own request</p>
                  <ul>
                    {receipt.alsoHeldAs.map(({ type, ref }) => (
                      <li key={type + ref}>
                        {labelOf(type)} · {ref}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </Notice>
          )}
          {lodge.feedback !== undefined && <Notice error>{lodge.feedback}</Notice>}
          <form key={revision} onSubmit={lodge.submit} className="grid min-w-0 gap-3">
            <Select label="Subject type" name="subjectType" defaultValue="staff">
              <option value="staff">Staff</option>
              <option value="buyer">Buyer</option>
              <option value="artisan">Artisan</option>
            </Select>
            <Field name="subjectRef" label="Subject account ID" required />
            <fieldset className="rights-choice">
              <legend>Request type</legend>
              <div>
                <label>
                  <input type="radio" name="requestType" value="access_export" defaultChecked />
                  <span>A copy</span>
                </label>
                <label>
                  <input type="radio" name="requestType" value="correction" />
                  <span>A correction</span>
                </label>
                <label>
                  <input type="radio" name="requestType" value="erasure" />
                  <span>An erasure</span>
                </label>
              </div>
            </fieldset>
            <Field name="receivedAt" label="Received at (IST)" type="datetime-local" required />
            <Field name="dueAt" label="Due at (IST)" type="datetime-local" required />
            <p className="text-xs text-muted">Use the confirmed deadline for this request.</p>
            <Button type="submit" disabled={lodge.busy} className="justify-self-start">
              Lodge request
            </Button>
          </form>
        </section>
        <section className="rights-queue" aria-labelledby="queue-heading">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 id="queue-heading" className="font-semibold">
              Open requests
            </h2>
            <Button variant="secondary" onClick={queue.reload}>
              Refresh rights requests
            </Button>
          </div>
          <PanelResult
            data={queue.result}
            retry={queue.reload}
            render={(data) =>
              data.length === 0 ? (
                <p className="text-sm text-muted">No open rights requests.</p>
              ) : (
                <>
                  <output>
                    {data.length} open ·{' '}
                    {data.filter((item) => dueStatus(item, now) === 'Due within a week').length} due
                    within a week ·{' '}
                    {data.filter((item) => dueStatus(item, now) === 'Overdue').length} overdue
                  </output>
                  <div className="auth-panel min-w-0">
                    <div className="rights-row" aria-hidden="true">
                      {['Request', 'Type and state', 'Subject', 'Received', 'Due'].map((title) => (
                        <span key={title}>{title}</span>
                      ))}
                    </div>
                    <ul>
                      {data.map((item) => (
                        <RequestCard
                          key={item.requestRef}
                          now={now}
                          item={item}
                          session={session}
                          stepUp={stepUp}
                          reload={queue.reload}
                        />
                      ))}
                    </ul>
                  </div>
                </>
              )
            }
          />
          <div className="rights-legend">
            Lifecycle{' '}
            {stages.map((stage) => (
              <span key={stage} data-state={stage}>
                {labelOf(stage)}
              </span>
            ))}
          </div>
        </section>
      </div>
    </section>
  );
}

function RequestCard({
  now,
  item,
  session,
  stepUp,
  reload,
}: {
  readonly item: RightsRequest;
  readonly now: number;
  readonly session: Session;
  readonly stepUp: () => void;
  readonly reload: () => void;
}) {
  const form = useForm(async (data) => {
    const action = value(data, 'action');
    const requestRef = item.requestRef;
    if (
      action === 'scope' ||
      action === 'approve' ||
      action === 'execute' ||
      action === 'complete'
    ) {
      await call('actOnRights', { action, requestRef });
    } else if (action === 'close') {
      const outcome = value(data, 'outcome');
      if (outcome === 'rejected' || outcome === 'withdrawn' || outcome === 'failed') {
        const input: RightsAction = {
          action,
          requestRef,
          outcome,
          reasonCode: value(data, 'reasonCode'),
        };
        await call('actOnRights', input);
      }
    }
    reload();
  }, stepUp);
  const commands: { action: RightsAction['action']; label: string }[] = [];
  if (item.state === 'received') commands.push({ action: 'scope', label: 'Assess scope' });
  if (
    item.type === 'erasure' &&
    item.state === 'awaiting_approval' &&
    item.approvedBy === null &&
    item.requestedBy !== session.userRef &&
    session.permissions.includes('privacy.erasure.approve')
  )
    commands.push({ action: 'approve', label: 'Approve erasure' });
  if (
    item.type === 'erasure' &&
    (item.state === 'awaiting_approval' || item.state === 'executing') &&
    item.approvedBy !== null &&
    item.approvedBy !== item.requestedBy &&
    session.permissions.includes('privacy.erasure.execute')
  )
    commands.push({ action: 'execute', label: 'Execute erasure' });
  if (item.type !== 'erasure' && (item.state === 'scope_assessed' || item.state === 'executing'))
    commands.push({ action: 'complete', label: 'Mark completed by hand' });

  const waiting = item.state === 'awaiting_approval' && item.approvedBy === null;
  const deadline = dueStatus(item, now);
  const conflict = item.approvedBy !== null && item.approvedBy === item.requestedBy;
  const state = conflict
    ? 'approval_conflict'
    : item.state === 'awaiting_approval' && item.approvedBy !== null
      ? 'approved'
      : item.state;
  return (
    <li data-waiting={waiting}>
      <details>
        <summary className="rights-row">
          <span>
            <small>Request</small>
            <code>{item.requestRef}</code>
          </span>
          <span>
            <small>Type and state</small>
            <span data-state={state}>
              {labelOf(item.type)} · {labelOf(state)}
            </span>
          </span>
          <span>
            <small>Subject</small>
            <span>
              <code>{item.subject.ref}</code>
              <em>{labelOf(item.subject.type)}</em>
            </span>
          </span>
          <span>
            <small>Received</small>
            <time dateTime={item.receivedAt}>{formatDateTime(item.receivedAt)}</time>
          </span>
          <span>
            <small>Due</small>
            <time dateTime={item.dueAt}>
              {formatDateTime(item.dueAt)}
              {deadline && <em data-due={deadline}>{deadline}</em>}
            </time>
          </span>
        </summary>
        <div className="rights-detail grid gap-3 text-sm">
          <p>Requested by {item.requestedBy}</p>
          {waiting && item.requestedBy === session.userRef && (
            <p>Waiting for a second person. You cannot approve your own request.</p>
          )}
          {conflict && (
            <Notice error>The requester and approver match. Refresh and check this request.</Notice>
          )}
          {item.approvedBy !== null && !conflict && (
            <p className="break-all">Approved by {item.approvedBy}</p>
          )}
          {item.scope.length > 0 && (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-sm">
                <thead>
                  <tr>
                    <th scope="col">Class</th>
                    <th scope="col">Disposition</th>
                    <th scope="col">Tokens</th>
                    <th scope="col">Basis</th>
                    <th scope="col">Shred from</th>
                  </tr>
                </thead>
                <tbody>
                  {item.scope.map((line) => (
                    <tr key={line.retentionClass}>
                      <td>{line.retentionClass}</td>
                      <td>{labelOf(line.disposition)}</td>
                      <td>{line.tokenCount}</td>
                      <td>{line.basis ?? '—'}</td>
                      <td>{line.shredNotBefore ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {form.feedback !== undefined && <Notice error>{form.feedback}</Notice>}
          <div className="flex flex-wrap gap-2">
            {commands.map(({ action, label }) => (
              <form key={action} onSubmit={form.submit}>
                <input type="hidden" name="action" value={action} />
                <Button
                  type="submit"
                  variant={action === 'execute' ? 'danger' : 'primary'}
                  disabled={form.busy}
                >
                  {label}
                </Button>
              </form>
            ))}
          </div>
          {(item.state === 'received' ||
            item.state === 'scope_assessed' ||
            item.state === 'awaiting_approval') && (
            <form
              className="grid max-w-lg items-end gap-2 sm:grid-cols-[1fr_1fr_auto]"
              onSubmit={form.submit}
            >
              <input type="hidden" name="action" value="close" />
              <label className="grid gap-1.5 text-sm font-semibold">
                Outcome
                <select name="outcome" defaultValue="" required>
                  <option value="" disabled>
                    Choose an outcome
                  </option>
                  <option value="rejected">Rejected</option>
                  <option value="withdrawn">Withdrawn</option>
                  <option value="failed">Failed</option>
                </select>
              </label>
              <ReasonField />
              <Button type="submit" variant="danger" disabled={form.busy}>
                Close request
              </Button>
            </form>
          )}
        </div>
      </details>
    </li>
  );
}
