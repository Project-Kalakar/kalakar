import { useState } from 'react';
import './approvals.css';
import type { AdminOutput } from '@kalakar/contracts/admin';
import { Button, Field, Notice } from '@kalakar/ui';
import { TemplateReview } from './template-writing.js';
import { PricingReview } from './pricing.js';
import { FirstRuleApproval } from './first-delivery.js';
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
  now,
  stepUp,
}: {
  readonly session: Session;
  readonly now: number;
  readonly stepUp: () => void;
}) {
  const [rejecting, setRejecting] = useState<string>();
  const [tab, setTab] = useState('waiting');
  const [result, setResult] = useState<string>();
  const pending = usePanel(inbox);
  const own = usePanel(mine);
  const canRequest =
    session.permissions.includes('system.role.assign') &&
    session.permissions.includes('system.super_admin.grant');
  const tabs = [
    {
      key: 'waiting',
      label: 'Waiting for your decision',
      count: pending.result.kind === 'ready' ? pending.result.data.length : null,
    },
    {
      key: 'mine',
      label: 'Your requests',
      count: own.result.kind === 'ready' ? own.result.data.length : null,
    },
    ...(canRequest ? [{ key: 'ask', label: 'Ask for approval', count: null }] : []),
  ];
  function select(key: string) {
    setResult(undefined);
    setRejecting(undefined);
    setTab(key);
    document.getElementById('approval-' + key)?.focus();
  }
  const ask = useForm(async (data) => {
    setResult(undefined);
    await call('requestSuperAdmin', {
      userRef: value(data, 'userRef'),
      justification: value(data, 'justification'),
    });
    own.reload();
    select('mine');
    setResult('Waiting for approval from another founder.');
  }, stepUp);
  const decide = useForm(async (data) => {
    setResult(undefined);
    const reason = value(data, 'reasonCode');
    const decision = value(data, 'decision');
    if (decision !== 'approved' && decision !== 'rejected') return;
    if (decision === 'rejected' && !reason) return;
    await call('decideApproval', {
      requestId: value(data, 'requestId'),
      decision,
      ...(reason === '' ? {} : { reasonCode: reason }),
    });
    setRejecting(undefined);
    pending.reload();
    setResult(decision === 'approved' ? 'Approval recorded.' : 'Rejection recorded.');
  }, stepUp);
  const apply = useForm(async (data) => {
    setResult(undefined);
    await call('grantRole', {
      userRef: value(data, 'userRef'),
      roleName: 'SUPER_ADMIN',
      approvalId: value(data, 'requestId'),
    });
    own.reload();
    setResult('Approved role granted.');
  }, stepUp);

  return (
    <section className="approval-page" aria-labelledby="approvals-heading">
      <header>
        <div className="grid gap-2">
          <span className="kicker">Workspace · two-person actions</span>
          <h1 id="approvals-heading">Approvals</h1>
        </div>
        <p>
          One person asks, another founder decides, then the first person completes it. Nobody can
          approve their own request.
        </p>
      </header>
      <div className="desk-tabs" role="tablist" aria-label="Approvals">
        {tabs.map(({ key, label, count }, index) => (
          <button
            type="button"
            key={key}
            id={'approval-' + key}
            role="tab"
            aria-selected={key === tab}
            aria-controls={'panel-' + key}
            tabIndex={key === tab ? 0 : -1}
            onClick={() => {
              select(key);
            }}
            onKeyDown={(event) => {
              const next =
                event.key === 'ArrowRight'
                  ? index + 1
                  : event.key === 'ArrowLeft'
                    ? index - 1
                    : event.key === 'Home'
                      ? 0
                      : event.key === 'End'
                        ? tabs.length - 1
                        : null;
              if (next === null) return;
              event.preventDefault();
              const item = tabs[(next + tabs.length) % tabs.length];
              if (item) select(item.key);
            }}
          >
            {label}
            {count !== null && <span>{count}</span>}
          </button>
        ))}
      </div>
      {result !== undefined && <Notice>{result}</Notice>}
      {canRequest && (
        <div role="tabpanel" id="panel-ask" aria-labelledby="approval-ask" hidden={tab !== 'ask'}>
          {tab === 'ask' && (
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
                <p id="why-hint" className="text-xs text-muted">
                  Describe the operational reason without names or contact details.
                </p>
                <Button type="submit" disabled={ask.busy} className="justify-self-start">
                  Request approval
                </Button>
              </form>
            </section>
          )}
        </div>
      )}
      <div
        role="tabpanel"
        id="panel-waiting"
        aria-labelledby="approval-waiting"
        hidden={tab !== 'waiting'}
      >
        {tab === 'waiting' && (
          <section className="grid min-w-0 gap-3">
            <Button
              variant="secondary"
              className="justify-self-end"
              onClick={pending.reload}
              disabled={decide.busy}
            >
              Refresh queue
            </Button>
            {decide.feedback !== undefined && <Notice error>{decide.feedback}</Notice>}
            <PanelResult
              data={pending.result}
              retry={pending.reload}
              render={(rows) =>
                rows.length === 0 ? (
                  <p className="approval-empty">No requests awaiting your decision.</p>
                ) : (
                  <ul className="grid gap-3">
                    {rows.map((item) => (
                      <li key={item.requestId} className="approval-card">
                        <ApprovalSummary now={now} item={item} session={session} stepUp={stepUp} />
                        {item.requestedBy === session.userRef ? (
                          <p>You asked for this, so you can’t decide it.</p>
                        ) : (
                          Date.parse(item.expiresAt) > now && (
                            <div className="approval-actions">
                              {rejecting === item.requestId ? (
                                <form onSubmit={decide.submit}>
                                  <input type="hidden" name="requestId" value={item.requestId} />
                                  <input type="hidden" name="decision" value="rejected" />
                                  <ReasonField />
                                  <Button type="submit" disabled={decide.busy} variant="danger">
                                    Confirm rejection
                                  </Button>
                                  <Button
                                    variant="secondary"
                                    disabled={decide.busy}
                                    onClick={() => {
                                      setRejecting(undefined);
                                    }}
                                  >
                                    Cancel
                                  </Button>
                                </form>
                              ) : (
                                <>
                                  {item.permission === 'notification.template.approve' ? (
                                    <TemplateReview
                                      ticket={item}
                                      action="approve"
                                      stepUp={stepUp}
                                      done={() => {
                                        pending.reload();
                                        setResult('Approval recorded.');
                                      }}
                                    />
                                  ) : item.permission === 'engine.rule_version.approve' &&
                                    item.subjectRef.startsWith('pricing.bands@') ? (
                                    <PricingReview
                                      catalogue={session.permissions.includes('catalogue.view')}
                                      subjectRef={item.subjectRef}
                                      writer={item.requestedBy}
                                    >
                                      <form onSubmit={decide.submit}>
                                        <input
                                          type="hidden"
                                          name="requestId"
                                          value={item.requestId}
                                        />
                                        <input type="hidden" name="decision" value="approved" />
                                        <Button type="submit" disabled={decide.busy}>
                                          Approve pricing map
                                        </Button>
                                      </form>
                                    </PricingReview>
                                  ) : item.permission === 'notification.rules.approve' ? (
                                    <FirstRuleApproval subjectRef={item.subjectRef}>
                                      <form onSubmit={decide.submit}>
                                        <input
                                          type="hidden"
                                          name="requestId"
                                          value={item.requestId}
                                        />
                                        <input type="hidden" name="decision" value="approved" />
                                        <Button type="submit" disabled={decide.busy}>
                                          Approve delivery rule
                                        </Button>
                                      </form>
                                    </FirstRuleApproval>
                                  ) : (
                                    <form onSubmit={decide.submit}>
                                      <input
                                        type="hidden"
                                        name="requestId"
                                        value={item.requestId}
                                      />
                                      <input type="hidden" name="decision" value="approved" />
                                      <Button type="submit" disabled={decide.busy}>
                                        Approve
                                      </Button>
                                    </form>
                                  )}
                                  <Button
                                    variant="danger"
                                    disabled={decide.busy}
                                    onClick={() => {
                                      setRejecting(item.requestId);
                                    }}
                                  >
                                    Reject
                                  </Button>
                                </>
                              )}
                            </div>
                          )
                        )}
                      </li>
                    ))}
                  </ul>
                )
              }
            />
          </section>
        )}
      </div>
      <div role="tabpanel" id="panel-mine" aria-labelledby="approval-mine" hidden={tab !== 'mine'}>
        {tab === 'mine' && (
          <section className="grid min-w-0 gap-3" aria-labelledby="mine-heading">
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
                  <p className="approval-empty">You have no approval requests.</p>
                ) : (
                  <ul className="grid gap-3">
                    {rows.map((item) => (
                      <li key={item.requestId} className="approval-card">
                        <ApprovalSummary now={now} item={item} session={session} stepUp={stepUp} />
                        <Status item={item} now={now} />
                        {item.permission === 'notification.template.approve' &&
                          item.requestedBy === session.userRef &&
                          (item.state === 'pending' || item.state === 'approved') &&
                          Date.parse(item.expiresAt) > now && (
                            <TemplateReview
                              ticket={item}
                              action={item.state === 'approved' ? 'activate' : 'inspect'}
                              stepUp={stepUp}
                              done={() => {
                                own.reload();
                                setResult('Template version put in force.');
                              }}
                            />
                          )}
                        {canRequest &&
                          item.requestedBy === session.userRef &&
                          item.state === 'approved' &&
                          Date.parse(item.expiresAt) > now &&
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
        )}
      </div>
    </section>
  );
}

const USER_REF = /^user_[0-7][0-9A-HJKMNP-TV-Z]{25}$/;

function ApprovalSummary({
  item,
  now,
  session,
  stepUp,
}: {
  readonly item: Approval | OwnApproval;
  readonly now: number;
  readonly session: Session;
  readonly stepUp: () => void;
}) {
  const canRead =
    session.permissions.includes('privacy.token.detokenize') &&
    session.permissions.includes('system.role.view');
  const remaining = Date.parse(item.expiresAt) - now;
  const active = !('state' in item) || item.state === 'approved' || item.state === 'pending';
  return (
    <>
      <div className="approval-meta">
        <code>{item.permission}</code>
        <span>two-person</span>
        {active && (
          <time
            dateTime={item.expiresAt}
            className={remaining < 4 * 3600000 ? 'text-refusal' : 'text-muted'}
          >
            {remaining <= 0 ? 'Expired' : 'Expires'} · {formatDateTime(item.expiresAt)}
          </time>
        )}
      </div>
      {item.permission === 'system.super_admin.grant' && <strong>Grant SUPER_ADMIN</strong>}
      <blockquote>“{item.justification}”</blockquote>
      <dl>
        <div>
          <dt>About</dt>
          <dd>{item.subjectRef}</dd>
          {canRead && USER_REF.test(item.subjectRef) && (
            <dd>
              <StaffName userRef={item.subjectRef} stepUp={stepUp} />
            </dd>
          )}
        </div>
        <div>
          <dt>Asked by</dt>
          <dd>{item.requestedBy}</dd>
          {canRead && item.requestedBy !== session.userRef && (
            <dd>
              <StaffName userRef={item.requestedBy} stepUp={stepUp} />
            </dd>
          )}
        </div>
        <div>
          <dt>Asked at</dt>
          <dd>{formatDateTime(item.requestedAt)}</dd>
        </div>
        <div>
          <dt>Request</dt>
          <dd>{item.requestId}</dd>
        </div>
      </dl>
    </>
  );
}

function Status({ item, now }: { readonly item: OwnApproval; readonly now: number }) {
  const state =
    (item.state === 'approved' || item.state === 'pending') && Date.parse(item.expiresAt) <= now
      ? 'expired'
      : item.state;
  return (
    <p className="request-state" data-state={state}>
      State · {labelOf(state)}
    </p>
  );
}
