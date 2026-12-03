import type { AdminInput, AdminOutput } from '@kalakar/contracts/admin';
import { Button, Field, Notice, Select } from '@kalakar/ui';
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

export function RightsScreen({
  session,
  stepUp,
}: {
  readonly session: Session;
  readonly stepUp: () => void;
}) {
  const queue = usePanel(open);
  const [receipt, setReceipt] = useState<AdminOutput<'lodgeRights'>>();
  const lodge = useForm(async (data) => {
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
    queue.reload();
  }, stepUp);
  return (
    <section className="grid gap-5" aria-labelledby="rights-heading">
      <h1 id="rights-heading" className="text-2xl font-semibold">
        Rights requests
      </h1>
      <section className="auth-panel grid gap-4 p-5" aria-labelledby="lodge-heading">
        <h2 id="lodge-heading" className="font-semibold">
          Lodge a rights request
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
        <form onSubmit={lodge.submit} className="grid max-w-2xl gap-3 sm:grid-cols-2">
          <Select label="Subject type" name="subjectType" defaultValue="staff">
            <option value="staff">Staff</option>
            <option value="buyer">Buyer</option>
            <option value="artisan">Artisan</option>
          </Select>
          <Field name="subjectRef" label="Subject account ID" required />
          <Select label="Request type" name="requestType" defaultValue="access_export">
            <option value="access_export">Access and export</option>
            <option value="correction">Correction</option>
            <option value="erasure">Erasure</option>
          </Select>
          <Field name="receivedAt" label="Received at (IST)" type="datetime-local" required />
          <Field name="dueAt" label="Due at (IST)" type="datetime-local" required />
          <Button type="submit" disabled={lodge.busy} className="self-end">
            Lodge request
          </Button>
        </form>
      </section>
      <section className="auth-panel grid gap-4 p-5" aria-labelledby="queue-heading">
        <div className="flex items-center justify-between gap-2">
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
              <p className="text-sm text-[#57665d]">No open rights requests.</p>
            ) : (
              <ul className="divide-y divide-[#e1e7df]">
                {data.map((item) => (
                  <RequestCard
                    key={item.requestRef}
                    item={item}
                    session={session}
                    stepUp={stepUp}
                    reload={queue.reload}
                  />
                ))}
              </ul>
            )
          }
        />
      </section>
    </section>
  );
}

function RequestCard({
  item,
  session,
  stepUp,
  reload,
}: {
  readonly item: RightsRequest;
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
    session.permissions.includes('privacy.erasure.execute')
  )
    commands.push({ action: 'execute', label: 'Execute erasure' });
  if (item.type !== 'erasure' && (item.state === 'scope_assessed' || item.state === 'executing'))
    commands.push({ action: 'complete', label: 'Mark completed by hand' });

  return (
    <li className="py-4">
      <details>
        <summary className="cursor-pointer text-sm">
          <strong className="break-all">{item.requestRef}</strong>
          <span className="ml-2 capitalize">
            {labelOf(item.type)} · {labelOf(item.state)}
          </span>
        </summary>
        <div className="mt-3 grid gap-3 text-sm">
          <p className="break-all">
            Subject · {labelOf(item.subject.type)} · {item.subject.ref}
          </p>
          <p>
            Received {formatDateTime(item.receivedAt)} · Due {formatDateTime(item.dueAt)}
          </p>
          {item.approvedBy !== null && <p className="break-all">Approved by {item.approvedBy}</p>}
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
          {item.state !== 'executing' && (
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
