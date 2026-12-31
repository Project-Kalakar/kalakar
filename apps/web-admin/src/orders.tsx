import { useCallback, useRef, useState } from 'react';
import type { AdminInput, AdminOutput } from '@kalakar/contracts/admin';
import { Button, Field, Notice, Select } from '@kalakar/ui';
import { call, type Session } from './api.js';
import { rupees } from './artisans.js';
import { formatDateTime, labelOf, PanelResult, usePanel } from './panel.js';
import { CLAIM_WORDS } from './returns.js';
import './orders.css';

type RecordView = AdminOutput<'registeredOrder'>;
type Page = AdminOutput<'orderRegister'>;
type Query = AdminInput<'orderRegister'>;
interface Desk {
  readonly session: Session;
  readonly returns: () => void;
}
const statuses = ['placed', 'paid', 'fulfilling', 'delivered', 'closed', 'cancelled'] as const;
const title = (key: string) => labelOf(key).replace(/^./, (first) => first.toUpperCase());
const day = (iso: string) =>
  new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeZone: 'Asia/Kolkata' }).format(
    new Date(iso + 'T00:00:00+05:30'),
  );

function Payment({ payment }: { readonly payment: RecordView['payment'] }) {
  return (
    <section className="order-card">
      <h2>Payment</h2>
      {payment.kind === 'unavailable' ? (
        <Notice error>Payment status unavailable. Refresh this order to try again.</Notice>
      ) : payment.kind === 'not_linked' ? (
        <p>No payment linked.</p>
      ) : (
        <>
          <strong>{title(payment.state)}</strong>
          <code>{payment.intent}</code>
          <dl>
            <dt>Source</dt>
            <dd>{payment.gateway === 'stand_in' ? 'Test gateway' : 'Razorpay'}</dd>
            <dt>Captured</dt>
            <dd>{rupees(payment.capturedMinor)}</dd>
            {payment.capturedAt && (
              <>
                <dt>Captured at</dt>
                <dd>{formatDateTime(payment.capturedAt)}</dd>
              </>
            )}
            <dt>Refunded</dt>
            <dd>{rupees(payment.refundedMinor)}</dd>
          </dl>
        </>
      )}
    </section>
  );
}

function Detail({ order, session, returns }: Desk & { readonly order: string }) {
  const load = useCallback(() => call('registeredOrder', { order }), [order]);
  const panel = usePanel(load);
  return (
    <PanelResult
      data={panel.result}
      retry={panel.reload}
      render={(o) =>
        o.order !== order || o.isSynthetic !== session.isSynthetic ? (
          <Notice error>Order unavailable. Check the order number and refresh.</Notice>
        ) : (
          <div className="order-info">
            <section className="order-card">
              <span className="kicker">
                {title(o.state)}
                {o.isSynthetic ? ' · Sample' : ''}
              </span>
              <h2>{rupees(o.payableMinor)} total</h2>
              <dl>
                <dt>Placed</dt>
                <dd>{formatDateTime(o.placedAt)}</dd>
                <dt>Buyer</dt>
                <dd>
                  <code>{o.buyer}</code>
                </dd>
                {o.cancelReason && (
                  <>
                    <dt>Cancellation</dt>
                    <dd>{o.cancelReason}</dd>
                  </>
                )}
                <dt>Dispatch by</dt>
                <dd>{day(o.promise.dispatchBy)}</dd>
                <dt>Delivery window</dt>
                <dd>
                  {day(o.promise.deliveryEarliest)} – {day(o.promise.deliveryLatest)}
                </dd>
              </dl>
            </section>
            <Payment payment={o.payment} />
            <section className="order-card">
              <h2>Pieces ({o.pieces})</h2>
              <ol>
                {o.lines.map((line) => (
                  <li key={line.lineNo}>
                    <strong>{rupees(line.unitPriceMinor)}</strong>
                    <code>{line.piece}</code>
                    <code>{line.listing}</code>
                  </li>
                ))}
              </ol>
              {o.returns.length > 0 && (
                <>
                  <h2>Returns</h2>
                  <ul>
                    {o.returns.map((r) => (
                      <li key={r.piece}>
                        <strong>
                          {CLAIM_WORDS[r.claim]} · {title(r.state)}
                        </strong>
                        <code>{r.piece}</code>
                        <small>{formatDateTime(r.requestedAt)}</small>
                      </li>
                    ))}
                  </ul>
                  {o.returns.some((r) => r.state === 'requested') && (
                    <div>
                      <Button variant="secondary" onClick={returns}>
                        Open returns queue
                      </Button>
                    </div>
                  )}
                </>
              )}
            </section>
            <section className="order-card">
              <h2>Timeline</h2>
              <ol className="order-timeline">
                {o.timeline.map((event, index) => (
                  <li key={String(index)}>
                    <strong>{title(event.kind)}</strong>
                    <span>
                      {title(event.confidence)}
                      {event.expectedOn && ' for ' + day(event.expectedOn)}
                    </span>
                    <small>{formatDateTime(event.occurredAt)}</small>
                  </li>
                ))}
              </ol>
              {o.timeline.length === 0 && <p>No timeline entries.</p>}
            </section>
          </div>
        )
      }
    />
  );
}

function Orders({
  query,
  open,
  older,
  session,
}: {
  readonly query: Query;
  readonly open: (s: string) => void;
  readonly older: (s: string) => void;
  readonly session: Session;
}) {
  const load = useCallback(() => call('orderRegister', query), [query]);
  const panel = usePanel(load);
  function list(page: Page) {
    if (
      page.items.some(
        (i) => i.isSynthetic !== session.isSynthetic || (query.state && i.state !== query.state),
      ) ||
      (page.next !== null && (page.next !== page.items.at(-1)?.order || page.next === query.before))
    )
      return <Notice error>Order list unavailable. Refresh orders to try again.</Notice>;
    if (page.items.length === 0) return <Notice>No orders on this page.</Notice>;
    const cursor = page.next;
    return (
      <>
        <div className="order-list">
          <table aria-label="Customer orders">
            <thead>
              <tr>
                <th>Order</th>
                <th>Placed</th>
                <th>Buyer</th>
                <th>Pieces</th>
                <th>Total</th>
                <th>Payment</th>
                <th>Fulfilment</th>
              </tr>
            </thead>
            <tbody>
              {page.items.map((item) => (
                <tr key={item.order}>
                  <td data-label="Order">
                    <button
                      type="button"
                      onClick={() => {
                        open(item.order);
                      }}
                    >
                      {item.order}
                    </button>
                  </td>
                  <td data-label="Placed">{formatDateTime(item.placedAt)}</td>
                  <td data-label="Buyer">
                    <code>{item.buyer}</code>
                  </td>
                  <td data-label="Pieces">{item.pieces}</td>
                  <td data-label="Total">
                    <strong>{rupees(item.payableMinor)}</strong>
                  </td>
                  <td data-label="Payment">
                    {item.hasPayment ? (
                      <button
                        type="button"
                        onClick={() => {
                          open(item.order);
                        }}
                      >
                        View payment
                      </button>
                    ) : (
                      'None linked'
                    )}
                  </td>
                  <td data-label="Fulfilment">{title(item.state)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {cursor !== null && (
          <div>
            <Button
              variant="secondary"
              onClick={() => {
                older(cursor);
              }}
            >
              Older orders
            </Button>
          </div>
        )}
      </>
    );
  }
  return <PanelResult data={panel.result} retry={panel.reload} render={list} />;
}

export function OrdersScreen({ session, returns }: Desk) {
  const [order, open] = useState<string>();
  const [rev, bump] = useState(0);
  const [query, filter] = useState<Query>({});
  const [message, say] = useState('');
  const heading = useRef<HTMLHeadingElement>(null);
  function focusTitle() {
    window.scrollTo(0, 0);
    requestAnimationFrame(() => {
      heading.current?.focus({ preventScroll: true });
    });
  }
  function choose(ref?: string) {
    say('');
    open(ref);
    focusTitle();
  }
  return (
    <section className="orders" aria-labelledby="orders-title">
      <header>
        <div>
          <span className="kicker">Shop &nbsp; / &nbsp; Orders</span>
          <h1 ref={heading} tabIndex={-1} id="orders-title">
            {order ? 'Order details' : 'Orders'}
          </h1>
          {order ? (
            <code>{order}</code>
          ) : (
            <p>Newest first · {session.isSynthetic ? 'Sample orders' : 'Customer orders'}</p>
          )}
        </div>
        <div className="order-actions">
          {order && (
            <Button
              variant="secondary"
              onClick={() => {
                choose();
              }}
            >
              Back to orders
            </Button>
          )}
          <Button
            variant="secondary"
            onClick={() => {
              bump((n) => n + 1);
            }}
          >
            {order ? 'Refresh order' : 'Refresh orders'}
          </Button>
        </div>
      </header>
      {order ? (
        <Detail key={order + String(rev)} order={order} session={session} returns={returns} />
      ) : (
        <>
          <div className="order-tools">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const text = new FormData(e.currentTarget).get('order');
                const ref = typeof text === 'string' ? text.trim() : '';
                if (!/^order_[0-7][0-9A-HJKMNP-TV-Z]{25}$/.test(ref)) {
                  say('Enter the complete order ID.');
                  return;
                }
                choose(ref);
              }}
            >
              <Field label="Order ID" name="order" required maxLength={40} autoComplete="off" />
              <Button type="submit">Find order</Button>
            </form>
            <Select
              label="Fulfilment"
              value={query.state ?? ''}
              onChange={(e) => {
                const state = statuses.find((s) => s === e.currentTarget.value);
                filter(state ? { state } : {});
              }}
            >
              <option value="">All orders</option>
              {statuses.map((s) => (
                <option key={s} value={s}>
                  {title(s)}
                </option>
              ))}
            </Select>
            <Button variant="secondary" onClick={returns}>
              Returns to decide
            </Button>
          </div>
          {message && <Notice error>{message}</Notice>}
          {query.before && (
            <div>
              <Button
                variant="secondary"
                onClick={() => {
                  filter(query.state ? { state: query.state } : {});
                  focusTitle();
                }}
              >
                Newest orders
              </Button>
            </div>
          )}
          <Orders
            key={String(rev) + JSON.stringify(query)}
            query={query}
            open={choose}
            session={session}
            older={(before) => {
              filter({ ...query, before });
              focusTitle();
            }}
          />
        </>
      )}
    </section>
  );
}
