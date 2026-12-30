import type { AdminOutput } from '@kalakar/contracts/admin';
import { Button, Notice } from '@kalakar/ui';
import { useRef, useState } from 'react';
import './returns.css';
import { call, type Session } from './api.js';
import { useForm, value } from './forms.js';
import { formatDateTime, PanelResult, usePanel } from './panel.js';

// Returns (decision 0103; F-14, DM-12 §09): each one a buyer asked, oldest first, decided here by a
// person with reasons. The buyer reads the reasons as the answer, and they are kept as F-14's training
// data. Damage in transit and a piece not as described may be approved; natural variation and a
// changed mind are declined (decision 0102). The hub then receives an approved piece.
type Asked = AdminOutput<'returns'>[number];

/** F-14's four claims, in the words the buyer chose them by. */
export const CLAIM_WORDS: Readonly<Record<Asked['claim'], string>> = {
  'RET.DAMAGED_IN_TRANSIT': 'Damaged in transit',
  'RET.MISDESCRIBED': 'Not as described',
  'RET.NATURAL_VARIATION': 'Natural variation of handwork',
  'RET.CHANGED_MIND': 'Changed their mind',
};

interface Desk {
  readonly session: Session;
  readonly stepUp: () => void;
}
const load = () => call('returns', null);

interface Saving {
  readonly saving: boolean;
  readonly setSaving: (saving: boolean) => void;
}
function Review({
  asked,
  session,
  stepUp,
  complete,
  setSaving,
}: Desk & Saving & { readonly asked: Asked; readonly complete: () => void }) {
  const [choice, choose] = useState<'approve' | 'decline'>();
  const [note, show] = useState<string | null>();
  const [invalid, warn] = useState(false);
  const approve =
    asked.approvable &&
    (asked.claim === 'RET.DAMAGED_IN_TRANSIT' || asked.claim === 'RET.MISDESCRIBED') &&
    session.permissions.includes('order.return.approve');
  const decline = session.permissions.includes('order.return.reject');
  const read =
    asked.hasNote &&
    asked.isSynthetic &&
    session.isSynthetic &&
    session.permissions.includes('privacy.token.detokenize');
  const reveal = useForm(async () => {
    const found = await call('returnNote', { request: asked.request });
    show(found.note);
  }, stepUp);
  const decide = useForm(async (data) => {
    const reasoning = value(data, 'reasoning').trim();
    if (!reasoning) {
      warn(true);
      return;
    }
    if (!choice || (choice === 'approve' ? !approve : !decline)) return;
    show(undefined);
    setSaving(true);
    try {
      await call('decideReturn', {
        request: asked.request,
        approve: choice === 'approve',
        reasoning,
      });
      complete();
    } finally {
      setSaving(false);
    }
  }, stepUp);
  const busy = reveal.busy || decide.busy;
  return (
    <li aria-label={'Return of ' + asked.piece} className="return-review">
      <header>
        <span className="kicker">Review {asked.isSynthetic ? ' · Sample' : ''}</span>
        <h2>{CLAIM_WORDS[asked.claim]}</h2>
        <code>{asked.request}</code>
      </header>
      <dl>
        <dt>Order</dt>
        <dd>
          <code>{asked.order}</code>
        </dd>
        <dt>Piece</dt>
        <dd>
          <code>{asked.piece}</code>
        </dd>
        <dt>Delivered</dt>
        <dd>{formatDateTime(asked.deliveredAt)}</dd>
        <dt>Requested</dt>
        <dd>{formatDateTime(asked.requestedAt)}</dd>
        <dt>Window closes</dt>
        <dd>{formatDateTime(asked.windowEndsAt)}</dd>
      </dl>
      {read &&
        (note === undefined ? (
          <form onSubmit={reveal.submit}>
            <Button type="submit" variant="secondary" disabled={busy}>
              Read buyer’s note
            </Button>
            {reveal.feedback && <Notice error>{reveal.feedback}</Notice>}
          </form>
        ) : note === null ? (
          <Notice>The note is no longer available.</Notice>
        ) : (
          <div className="return-note">
            <p dir="auto">{note}</p>
            <Button
              variant="secondary"
              onClick={() => {
                show(undefined);
              }}
            >
              Hide note
            </Button>
          </div>
        ))}
      {!asked.approvable && (
        <Notice>This reason is outside the return policy. It cannot be approved.</Notice>
      )}
      {(approve || decline) && (
        <form
          className="return-decision"
          onSubmit={decide.submit}
          aria-label={'Decide the return of ' + asked.piece}
        >
          <fieldset disabled={busy}>
            <legend>Decision</legend>
            {approve && (
              <label>
                <input
                  type="radio"
                  name="decision"
                  required
                  checked={choice === 'approve'}
                  onChange={() => {
                    choose('approve');
                  }}
                />{' '}
                Approve: the piece comes back to the hub
              </label>
            )}
            {decline && (
              <label>
                <input
                  type="radio"
                  name="decision"
                  required
                  checked={choice === 'decline'}
                  onChange={() => {
                    choose('decline');
                  }}
                />{' '}
                Decline
              </label>
            )}
          </fieldset>
          <label>
            Reasons the buyer will read
            <textarea
              name="reasoning"
              maxLength={2000}
              rows={4}
              required
              disabled={busy}
              onChange={() => {
                warn(false);
              }}
              aria-describedby="reason-guidance"
            />
          </label>
          <p id="reason-guidance">
            Explain the decision in plain language. Leave out personal details.
          </p>
          {invalid && <Notice error>Enter a reason before recording the decision.</Notice>}
          {decide.feedback && <Notice error>{decide.feedback}</Notice>}
          <div>
            <Button type="submit" disabled={busy || !choice}>
              Record the decision
            </Button>
          </div>
        </form>
      )}
    </li>
  );
}

function Queue({
  items,
  complete,
  ...desk
}: Desk & Saving & { readonly items: Asked[]; readonly complete: () => void }) {
  const [selected, select] = useState<string>();
  const review = useRef<HTMLUListElement>(null);
  const asked = items.find((one) => one.request === selected) ?? items[0];
  if (
    items.some(
      (item) => item.isSynthetic !== desk.session.isSynthetic || item.state !== 'requested',
    )
  )
    return <Notice error>Requests unavailable. Refresh the queue before reviewing.</Notice>;
  if (!asked) return <Notice>No return is waiting for a decision.</Notice>;
  function open(id: string) {
    select(id);
    requestAnimationFrame(() => {
      review.current?.focus({ preventScroll: true });
      review.current?.scrollIntoView({ block: 'start' });
    });
  }
  return (
    <div className="return-queue">
      <section className="return-requests" aria-labelledby="return-requests">
        <header>
          <h2 id="return-requests">Requests</h2>
          <p>Oldest first · {items.length === 200 ? 'First 200' : String(items.length)} shown</p>
        </header>
        <div className="return-scroll">
          <table aria-label="Return requests">
            <thead>
              <tr>
                <th>Return</th>
                <th>Order</th>
                <th>Piece</th>
                <th>Reason</th>
              </tr>
            </thead>
            <tbody>
              {items.map((one) => (
                <tr key={one.request} aria-current={one.request === asked.request}>
                  <td data-label="Return">
                    <button
                      type="button"
                      disabled={desk.saving}
                      onClick={() => {
                        open(one.request);
                      }}
                      aria-controls="return-panel"
                      aria-pressed={one.request === asked.request}
                      aria-label={'Review ' + one.request}
                    >
                      {one.request}
                    </button>
                  </td>
                  <td data-label="Order">
                    <code>{one.order}</code>
                  </td>
                  <td data-label="Piece">
                    <code>{one.piece}</code>
                  </td>
                  <td data-label="Reason">{CLAIM_WORDS[one.claim]}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <ul ref={review} id="return-panel" tabIndex={-1} aria-label="Selected request">
        <Review key={asked.request} asked={asked} complete={complete} {...desk} />
      </ul>
    </div>
  );
}

function Requests({ complete, ...desk }: Desk & Saving & { readonly complete: () => void }) {
  const panel = usePanel(load);
  return (
    <PanelResult
      data={panel.result}
      retry={panel.reload}
      render={(items) => <Queue items={items} {...desk} complete={complete} />}
    />
  );
}

export function ReturnsScreen(desk: Desk) {
  const [saving, setSaving] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const [revision, bump] = useState(0);
  const [recorded, confirm] = useState(false);
  function refresh(success: boolean) {
    heading.current?.focus();
    confirm(success);
    bump((n) => n + 1);
  }
  return (
    <section className="returns" aria-labelledby="returns-heading">
      <header>
        <div>
          <span className="kicker">Orders &nbsp; / &nbsp; Returns</span>
          <h1 ref={heading} tabIndex={-1} id="returns-heading">
            Returns to decide
          </h1>
        </div>
        <Button
          variant="secondary"
          disabled={saving}
          onClick={() => {
            refresh(false);
          }}
        >
          Refresh requests
        </Button>
      </header>
      <p>
        Buyers can ask within seven days of delivery. The hub inspects approved returns. A refund
        for a returned piece follows its credit note.
      </p>
      {recorded && <Notice>Decision recorded.</Notice>}
      <Requests
        key={revision}
        saving={saving}
        setSaving={setSaving}
        {...desk}
        complete={() => {
          refresh(true);
        }}
      />
    </section>
  );
}
