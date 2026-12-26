import { useState, type ReactNode } from 'react';
import type { AdminOutput } from '@kalakar/contracts/admin';
import { Button, Notice } from '@kalakar/ui';
import { call } from './api.js';
import { useForm, value } from './forms.js';
import { formatDateTime, labelOf, PanelResult, usePanel } from './panel.js';

type Choice = AdminOutput<'firstDeliveryChoices'>[number];
type Rule = AdminOutput<'deliveryRules'>['items'][number];
type Request = AdminOutput<'ownApprovals'>[number];
const channels = { whatsapp: 'WhatsApp', sms: 'SMS', email: 'Email' };
const pad = (value: number) => String(value).padStart(2, '0');
const clock = (minute: number) => pad(Math.floor(minute / 60)) + ':' + pad(minute % 60);
const people = {
  buyer: 'Buyer',
  artisan: 'Artisan',
  staff: 'Staff',
  corporateContact: 'Corporate contact',
};
export function PolicyBody({ row }: { readonly row: Pick<Rule, 'quietHours' | 'categories'> }) {
  const quiet = row.quietHours;
  return (
    <>
      <p>
        {quiet === null
          ? 'No quiet hours.'
          : 'Quiet hours from ' +
            clock(quiet.start) +
            ' to ' +
            clock(quiet.end) +
            ' in the recipient’s time zone.'}
      </p>
      <small>
        Routes show the order of attempts. Delivery also depends on consent, available templates and
        providers.
      </small>
      {row.categories.map((c) => (
        <section key={c.name} className="delivery-category">
          <h3>{labelOf(c.name)}</h3>
          <p>
            {c.purpose} · {c.urgent ? 'Urgent' : 'Standard'} ·{' '}
            {c.allowsOptOut ? 'Can opt out' : 'No opt-out'}
          </p>
          <p>
            {c.throttleSeconds === null
              ? 'No throttle'
              : c.throttleSeconds === 604800
                ? 'Throttle window of one week'
                : 'Throttle window of ' + String(c.throttleSeconds) + ' seconds'}
          </p>
          <dl>
            {(['buyer', 'artisan', 'staff', 'corporateContact'] as const).map((person) => (
              <div key={person}>
                <dt>{people[person]}</dt>
                <dd>
                  {c.chains[person].map((channel) => channels[channel]).join(' → ') ||
                    'In app only'}
                </dd>
              </div>
            ))}
          </dl>
        </section>
      ))}
    </>
  );
}

const options = () => call('firstDeliveryChoices', null);
async function review() {
  const [choices, own] = await Promise.all([options(), call('ownApprovals', null)]);
  return { choices, own };
}
interface Ceremony {
  readonly stepUp: () => void;
  readonly now: number;
}
function Draft({ choice }: { readonly choice: Choice }) {
  return (
    <div className="delivery-draft">
      <span className="kicker">Proposed version 1{choice.isSynthetic ? ' · Sample' : ''}</span>
      <PolicyBody row={choice} />
      <small>Approval subject</small>
      <code>{choice.subjectRef}</code>
    </div>
  );
}

/** The second person sees the server's exact subject, even if the writer's free text differs. */
export function FirstRuleApproval({
  subjectRef,
  children,
}: {
  readonly subjectRef: string;
  readonly children: ReactNode;
}) {
  const [open, show] = useState(false);
  if (!open)
    return (
      <Button
        variant="secondary"
        onClick={() => {
          show(true);
        }}
      >
        Read delivery proposal
      </Button>
    );
  return <Review subjectRef={subjectRef}>{children}</Review>;
}
function Review({
  subjectRef,
  children,
}: {
  readonly subjectRef: string;
  readonly children: ReactNode;
}) {
  const panel = usePanel(options);
  return (
    <PanelResult
      data={panel.result}
      retry={panel.reload}
      render={(choices) => {
        const exact = choices.find((choice) => choice.subjectRef === subjectRef);
        return exact === undefined ? (
          <Notice error>
            This proposal is unavailable. Check the delivery register before deciding.
          </Notice>
        ) : (
          <div className="delivery-review">
            <Draft choice={exact} />
            <p>Approval lets the requester put this version in force.</p>
            {children}
          </div>
        );
      }}
    />
  );
}

export function FirstDelivery({ stepUp, now }: Ceremony) {
  const [open, show] = useState(false);
  const [done, confirm] = useState(false);
  if (done)
    return <Notice>Version 1 was put in force. Refresh versions to see the register.</Notice>;
  return (
    <>
      <p className="delivery-empty">No delivery rule is in force. Messages cannot be queued.</p>
      {open ? (
        <Setup
          stepUp={stepUp}
          now={now}
          activated={() => {
            confirm(true);
          }}
        />
      ) : (
        <div>
          <Button
            variant="secondary"
            onClick={() => {
              show(true);
            }}
          >
            Review the first delivery rule
          </Button>
        </div>
      )}
    </>
  );
}

function Setup({ stepUp, now, activated }: Ceremony & { readonly activated: () => void }) {
  const panel = usePanel(review);
  const [asked, setAsked] = useState<AdminOutput<'requestFirstDelivery'>>();
  if (asked)
    return (
      <Notice>
        Request {asked.requestId} sent for a second decision. It expires{' '}
        {formatDateTime(asked.expiresAt)}. Refresh versions to check it.
      </Notice>
    );
  return (
    <PanelResult
      data={panel.result}
      retry={panel.reload}
      render={({ choices, own }) => {
        if (!choices.length) return <Notice>Refresh versions to see the current register.</Notice>;
        const active = own.flatMap((ticket) => {
          const choice = choices.find((c) => c.subjectRef === ticket.subjectRef);
          return choice !== undefined &&
            ticket.permission === 'notification.rules.approve' &&
            (ticket.state === 'approved' || ticket.state === 'pending') &&
            Date.parse(ticket.expiresAt) > now
            ? [{ ticket, choice }]
            : [];
        });
        return active.length ? (
          <>
            {active.map(({ ticket, choice }) => (
              <RequestStatus
                key={ticket.requestId}
                ticket={ticket}
                choice={choice}
                stepUp={stepUp}
                activated={activated}
              />
            ))}
          </>
        ) : (
          <Choose choices={choices} stepUp={stepUp} asked={setAsked} />
        );
      }}
    />
  );
}
function RequestStatus({
  ticket,
  choice,
  stepUp,
  activated,
}: {
  readonly ticket: Request;
  readonly choice: Choice;
  readonly stepUp: () => void;
  readonly activated: () => void;
}) {
  const form = useForm(async () => {
    await call('activateFirstDelivery', {
      approvalId: ticket.requestId,
      subjectRef: choice.subjectRef,
    });
    activated();
  }, stepUp);
  return (
    <article>
      <h2>{ticket.state === 'approved' ? 'Approved by another person' : 'Waiting for approval'}</h2>
      <p>
        Request {ticket.requestId} · Expires {formatDateTime(ticket.expiresAt)}
      </p>
      <Draft choice={choice} />
      {ticket.state === 'approved' && (
        <form className="delivery-action" onSubmit={form.submit}>
          <label>
            <input type="checkbox" required /> Put this exact version in force for new
            notifications.
          </label>
          {form.feedback !== undefined && (
            <Notice error>
              {form.feedback} Refresh versions before retrying. A spent approval cannot be used
              again.
            </Notice>
          )}
          <Button type="submit" disabled={form.busy}>
            Activate version 1
          </Button>
        </form>
      )}
    </article>
  );
}

function Choose({
  choices,
  asked,
  stepUp,
}: {
  readonly choices: Choice[];
  readonly asked: (ticket: AdminOutput<'requestFirstDelivery'>) => void;
  readonly stepUp: () => void;
}) {
  const [quiet, hours] = useState('');
  const [weekly, limit] = useState('');
  const choice =
    quiet && weekly
      ? choices.find(
          (c) =>
            (c.quietHours !== null) === (quiet === 'yes') &&
            c.categories.some(
              (cat) =>
                cat.name === 'new_pieces' && (cat.throttleSeconds !== null) === (weekly === 'yes'),
            ),
        )
      : undefined;
  const form = useForm(async (data) => {
    if (!choice) return;
    asked(
      await call('requestFirstDelivery', {
        subjectRef: choice.subjectRef,
        justification: value(data, 'justification'),
      }),
    );
  }, stepUp);
  return (
    <article>
      <h2>Review the first delivery rule</h2>
      <p>
        Choose both optional settings, then check all six categories. A second person reviews the
        same proposal.
      </p>
      <div className="delivery-choices">
        <label>
          Quiet hours
          <select
            value={quiet}
            disabled={form.busy}
            onChange={(event) => {
              hours(event.target.value);
            }}
          >
            <option value="">Choose hours</option>
            <option value="no">No quiet hours</option>
            <option value="yes">21:00 to 08:00 local time</option>
          </select>
        </label>
        <label>
          New pieces per buyer
          <select
            value={weekly}
            disabled={form.busy}
            onChange={(event) => {
              limit(event.target.value);
            }}
          >
            <option value="">Choose a limit</option>
            <option value="no">No throttle</option>
            <option value="yes">One message per week</option>
          </select>
        </label>
      </div>
      {choice && (
        <>
          <Draft choice={choice} />
          <form key={choice.subjectRef} className="delivery-action" onSubmit={form.submit}>
            <label>
              Reason for this proposal
              <textarea
                required
                minLength={10}
                maxLength={500}
                name="justification"
                disabled={form.busy}
              />
            </label>
            <small>Use 10 to 500 characters. Leave out personal information.</small>
            {form.feedback !== undefined && <Notice error>{form.feedback}</Notice>}
            <Button type="submit" disabled={form.busy}>
              Request a second decision
            </Button>
          </form>
        </>
      )}
    </article>
  );
}
