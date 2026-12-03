import type { AdminOutput } from '@kalakar/contracts/admin';
import { Button, Field, Notice } from '@kalakar/ui';
import { call, type Session } from './api.js';
import { useForm, value } from './forms.js';
import { formatDateTime, labelOf, PanelResult, usePanel } from './panel.js';
import { ReasonField, StaffName } from './staff.js';

type Approval = AdminOutput<'pendingApprovals'>[number];
type OwnApproval = AdminOutput<'ownApprovals'>[number];

const inbox = () => call('pendingApprovals', null);
const mine = () => call('ownApprovals', null);

export function ApprovalsScreen({
  session,
  stepUp,
}: {
  readonly session: Session;
  readonly stepUp: () => void;
}) {
  const pending = usePanel(inbox);
  const own = usePanel(mine);
  const canRequest =
    session.permissions.includes('system.role.assign') &&
    session.permissions.includes('system.super_admin.grant');
  const ask = useForm(async (data) => {
    await call('requestSuperAdmin', {
      userRef: value(data, 'userRef'),
      justification: value(data, 'justification'),
    });
    own.reload();
  }, stepUp);
  const decide = useForm(async (data) => {
    const reason = value(data, 'reasonCode');
    await call('decideApproval', {
      requestId: value(data, 'requestId'),
      decision: value(data, 'decision') === 'rejected' ? 'rejected' : 'approved',
      ...(reason === '' ? {} : { reasonCode: reason }),
    });
    pending.reload();
  }, stepUp);
  const apply = useForm(async (data) => {
    await call('grantRole', {
      userRef: value(data, 'userRef'),
      roleName: 'SUPER_ADMIN',
      approvalId: value(data, 'requestId'),
    });
    own.reload();
  }, stepUp);

  return (
    <section className="grid gap-5" aria-labelledby="approvals-heading">
      <h1 id="approvals-heading" className="text-2xl font-semibold">
        Approvals
      </h1>
      {canRequest && (
        <section className="auth-panel grid gap-4 p-5" aria-labelledby="request-heading">
          <h2 id="request-heading" className="font-semibold">
            Request SUPER_ADMIN access for staff
          </h2>
          {ask.feedback !== undefined && <Notice error>{ask.feedback}</Notice>}
          <form onSubmit={ask.submit} className="grid max-w-lg gap-3">
            <Field
              name="userRef"
              label="Staff account ID"
              pattern="user_[0-7][0-9A-HJKMNP-TV-Z]{25}"
              required
            />
            <label className="grid gap-1.5 text-sm font-semibold">
              Justification
              <textarea
                name="justification"
                minLength={10}
                maxLength={500}
                rows={3}
                aria-describedby="why-hint"
                required
              />
            </label>
            <p id="why-hint" className="text-xs text-[#57665d]">
              Describe the operational reason without names or contact details.
            </p>
            <Button type="submit" disabled={ask.busy} className="justify-self-start">
              Request approval
            </Button>
          </form>
        </section>
      )}

      <section className="auth-panel grid gap-4 p-5" aria-labelledby="inbox-heading">
        <h2 id="inbox-heading" className="font-semibold">
          Awaiting your decision
        </h2>
        {decide.feedback !== undefined && <Notice error>{decide.feedback}</Notice>}
        <PanelResult
          data={pending.result}
          retry={pending.reload}
          render={(rows) =>
            rows.length === 0 ? (
              <p className="text-sm text-[#57665d]">No requests awaiting your decision.</p>
            ) : (
              <ul className="grid gap-3">
                {rows.map((item) => (
                  <li
                    key={item.requestId}
                    className="grid gap-3 rounded-md border border-[#dce1d8] p-4"
                  >
                    <ApprovalSummary item={item} session={session} stepUp={stepUp} />
                    <div className="grid gap-3 sm:grid-cols-[auto_1fr] sm:items-end">
                      <form onSubmit={decide.submit}>
                        <input type="hidden" name="requestId" value={item.requestId} />
                        <input type="hidden" name="decision" value="approved" />
                        <Button type="submit" disabled={decide.busy}>
                          Approve
                        </Button>
                      </form>
                      <form onSubmit={decide.submit} className="flex flex-wrap items-end gap-2">
                        <input type="hidden" name="requestId" value={item.requestId} />
                        <input type="hidden" name="decision" value="rejected" />
                        <ReasonField required={false} />
                        <Button type="submit" disabled={decide.busy} variant="danger">
                          Reject
                        </Button>
                      </form>
                    </div>
                  </li>
                ))}
              </ul>
            )
          }
        />
      </section>

      <section className="auth-panel grid gap-4 p-5" aria-labelledby="mine-heading">
        <div className="flex items-center justify-between gap-2">
          <h2 id="mine-heading" className="font-semibold">
            Your requests
          </h2>
          <Button variant="secondary" onClick={own.reload}>
            Refresh requests
          </Button>
        </div>
        {apply.feedback !== undefined && <Notice error>{apply.feedback}</Notice>}
        <PanelResult
          data={own.result}
          retry={own.reload}
          render={(rows) =>
            rows.length === 0 ? (
              <p className="text-sm text-[#57665d]">You have no approval requests.</p>
            ) : (
              <ul className="grid gap-3">
                {rows.map((item) => (
                  <li
                    key={item.requestId}
                    className="grid gap-3 rounded-md border border-[#dce1d8] p-4"
                  >
                    <ApprovalSummary item={item} session={session} stepUp={stepUp} />
                    <Status item={item} />
                    {canRequest &&
                      item.state === 'approved' &&
                      item.permission === 'system.super_admin.grant' && (
                        <form onSubmit={apply.submit}>
                          <input type="hidden" name="userRef" value={item.subjectRef} />
                          <input type="hidden" name="requestId" value={item.requestId} />
                          <Button type="submit" disabled={apply.busy}>
                            Grant approved role
                          </Button>
                        </form>
                      )}
                  </li>
                ))}
              </ul>
            )
          }
        />
      </section>
    </section>
  );
}

const USER_REF = /^user_[0-7][0-9A-HJKMNP-TV-Z]{25}$/;

function ApprovalSummary({
  item,
  session,
  stepUp,
}: {
  readonly item: Approval;
  readonly session: Session;
  readonly stepUp: () => void;
}) {
  const canRead =
    session.permissions.includes('privacy.token.detokenize') &&
    session.permissions.includes('system.role.view');
  return (
    <div className="grid gap-1 text-sm">
      <strong>
        {item.permission === 'system.super_admin.grant' ? 'Grant SUPER_ADMIN' : item.permission}
      </strong>
      <p className="break-all font-mono text-xs">Subject {item.subjectRef}</p>
      {canRead && USER_REF.test(item.subjectRef) && (
        <StaffName userRef={item.subjectRef} stepUp={stepUp} />
      )}
      <p className="break-all font-mono text-xs">Requested by {item.requestedBy}</p>
      {canRead && item.requestedBy !== session.userRef && (
        <StaffName userRef={item.requestedBy} stepUp={stepUp} />
      )}
      <p>{item.justification}</p>
      <p className="text-xs text-[#57665d]">
        Requested {formatDateTime(item.requestedAt)} · Expires {formatDateTime(item.expiresAt)}
      </p>
    </div>
  );
}

function Status({ item }: { readonly item: OwnApproval }) {
  return <p className="text-sm capitalize">State · {labelOf(item.state)}</p>;
}
