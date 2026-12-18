'use client';

import type { BuyerAccount, BuyerAddress, BuyerOrder } from '@kalakar/contracts/buyer';
import Link from 'next/link';
import { useCallback, useEffect, useState, type CSSProperties } from 'react';
import { addressLines } from '../lib/address';
import { date } from '../lib/format';
import {
  addresses as readAddresses,
  order as readOrder,
  orders as readOrders,
  readAccount,
  removeAddress,
  rupeesOf,
  wordsOf,
} from '../lib/shop';
import { stateName } from '../lib/states';
import { useBuyer } from './buyer-session';
import { Photo } from './picture';

const label: CSSProperties = {
  font: '500 11px/1 var(--font-body)',
  letterSpacing: 'var(--track-label)',
  textTransform: 'uppercase',
  color: 'var(--text-2)',
};
const display = (size: string): CSSProperties => ({
  margin: 0,
  font: `500 ${size}/1.02 var(--font-display)`,
  fontVariationSettings: 'var(--display-axes)',
  letterSpacing: '-.02em',
});
const page: CSSProperties = {
  maxWidth: 'var(--page-max)',
  margin: '0 auto',
  padding: 'clamp(28px,4vw,56px) var(--gutter) clamp(72px,9vw,120px)',
};

/** Each state as the buyer reads it, and the colour of its dot. */
const STATE_WORDS: Readonly<Record<BuyerOrder['state'], { word: string; dot: string }>> = {
  placed: { word: 'Placed', dot: 'var(--hallmark)' },
  paid: { word: 'Paid', dot: 'var(--trust)' },
  fulfilling: { word: 'On its way', dot: 'var(--trust)' },
  delivered: { word: 'Delivered', dot: 'var(--trust)' },
  closed: { word: 'Complete', dot: 'var(--text-3)' },
  cancelled: { word: 'Cancelled', dot: 'var(--danger)' },
};
/** A timeline entry's kind as the buyer reads it: DM-12's own kinds (§08). */
const ENTRY_WORDS: Readonly<Record<string, string>> = {
  order_placed: 'Order placed',
  payment_confirmed: 'Payment received',
  artisan_confirmed: 'The maker confirmed it',
  left_cluster: 'Left the maker’s village',
  arrived_at_hub: 'Arrived at our hub',
  quality_checked: 'Checked by hand',
  packed: 'Packed, with its story card',
  handed_to_courier: 'With the courier',
  in_transit: 'On its way',
  out_for_delivery: 'Out for delivery',
  delivery_attempted: 'Delivery attempted',
  delivered: 'Delivered',
  expected_arrival: 'Expected at our hub',
  expected_delivery: 'Expected delivery',
  substitution_offered: 'A choice for you',
  date_revised: 'Delivery date revised',
  return_requested: 'Return requested',
  return_received: 'Return received',
  refunded: 'Refunded',
  cancelled: 'Order cancelled',
};

function SignedOut() {
  return (
    <div style={{ ...page, display: 'flex', flexDirection: 'column', gap: '20px' }}>
      <span style={{ ...label, color: 'var(--brand)' }}>Your account</span>
      <h1 style={display('clamp(44px,6vw,88px)')}>
        Sign in to see <i style={{ fontWeight: 400 }}>your orders.</i>
      </h1>
      <Link
        href="/sign-in?next=/account"
        className="ink-button"
        style={{
          alignSelf: 'flex-start',
          minHeight: '52px',
          display: 'flex',
          alignItems: 'center',
          padding: '0 26px',
          background: 'var(--text)',
          color: 'var(--bg)',
          font: '500 12px/1 var(--font-body)',
          letterSpacing: 'var(--track-label)',
          textTransform: 'uppercase',
        }}
      >
        Sign in
      </Link>
    </div>
  );
}

function StateWord({ state }: { state: BuyerOrder['state'] }) {
  const { word, dot } = STATE_WORDS[state];
  return (
    <span
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: '8px',
        font: '500 11px/1 var(--font-body)',
        letterSpacing: 'var(--track-label)',
        textTransform: 'uppercase',
        whiteSpace: 'nowrap',
      }}
    >
      <span style={{ width: '8px', height: '8px', borderRadius: '50%', background: dot }} />
      {word}
    </span>
  );
}

/**
 * Account.dc.html's account card: the initial, the name and the address Google gave, read as the
 * buyer's own (decision 0101). With no name, the address stands alone.
 */
function AccountCard({ account }: { account: BuyerAccount }) {
  const first = (account.name ?? account.email ?? '').trim().charAt(0).toUpperCase();
  return (
    <div
      data-account
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: '16px',
        minWidth: 0,
        marginTop: '40px',
        padding: '22px',
        background: 'var(--surface)',
        border: '1px solid var(--line)',
      }}
    >
      <span
        aria-hidden="true"
        style={{
          width: '56px',
          height: '56px',
          flex: 'none',
          borderRadius: '50%',
          background: 'var(--sunken)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          font: '500 24px/1 var(--font-display)',
        }}
      >
        {first}
      </span>
      <span style={{ display: 'flex', flexDirection: 'column', gap: '5px', minWidth: 0 }}>
        {account.name !== null && (
          <span style={{ font: '500 18px/1.2 var(--font-body)', overflowWrap: 'anywhere' }}>
            {account.name}
          </span>
        )}
        <span
          style={{
            font: '400 14px/1.3 var(--font-body)',
            color: 'var(--text-3)',
            overflowWrap: 'anywhere',
          }}
        >
          {account.email === null
            ? 'Signed in with Google'
            : `${account.email} · signed in with Google`}
        </span>
      </span>
    </div>
  );
}

/** Account.dc.html (README §8, 18 and 21): the buyer's orders and saved addresses. */
export function AccountView() {
  const { state, signOut } = useBuyer();
  const [found, setFound] = useState<BuyerOrder[] | null>(null);
  const [saved, setSaved] = useState<BuyerAddress[]>([]);
  const [me, setMe] = useState<BuyerAccount | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const load = useCallback(async () => {
    if (state.kind !== 'signed-in') return;
    try {
      const [orders, addresses, account] = await Promise.all([
        readOrders(),
        readAddresses(),
        readAccount(),
      ]);
      setFound(orders);
      setSaved(addresses);
      setMe(account);
    } catch (error) {
      setProblem(wordsOf(error));
    }
  }, [state.kind]);
  useEffect(() => {
    void load();
  }, [load]);

  if (state.kind === 'signed-out') return <SignedOut />;
  return (
    <div data-screen-label="Account" style={page}>
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          justifyContent: 'space-between',
          alignItems: 'flex-end',
          gap: '12px 24px',
          paddingBottom: '22px',
          borderBottom: '1px solid var(--text)',
        }}
      >
        <h1 style={display('clamp(40px,5vw,72px)')}>Your orders</h1>
        <button
          type="button"
          onClick={() => void signOut()}
          style={{
            padding: '0 0 3px',
            border: 0,
            borderBottom: '1px solid var(--line-strong)',
            background: 'none',
            font: '400 13.5px/1 var(--font-body)',
            color: 'var(--text-2)',
            cursor: 'pointer',
          }}
        >
          Sign out
        </button>
      </div>
      {problem !== null && (
        <p role="alert" style={{ color: 'var(--danger)' }}>
          {problem}
        </p>
      )}
      {found === null && problem === null && (
        <p style={{ color: 'var(--text-3)' }}>Opening your orders…</p>
      )}
      {found !== null && found.length === 0 && (
        <p style={{ font: '400 16px/1.6 var(--font-body)', color: 'var(--text-2)' }}>
          No orders yet. <Link href="/">Begin the gallery walk →</Link>
        </p>
      )}
      {found?.map((one) => (
        <Link
          key={one.order}
          href={`/account/orders/${one.order}`}
          data-order={one.order}
          style={{
            display: 'grid',
            gridTemplateColumns: 'minmax(0,1fr) auto',
            gap: '10px 24px',
            padding: '22px 0',
            borderBottom: '1px solid var(--line)',
            color: 'var(--text)',
          }}
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', minWidth: 0 }}>
            <span
              style={{
                font: '400 13px/1 var(--font-code)',
                color: 'var(--text-3)',
                overflowWrap: 'anywhere',
              }}
            >
              {one.order} · {date(one.placedAt)}
            </span>
            <span style={{ font: '500 18px/1.3 var(--font-display)', overflowWrap: 'anywhere' }}>
              {one.lines.map((line) => line.card?.title ?? 'A piece').join(', ')}
            </span>
            <StateWord state={one.state} />
          </div>
          <span style={{ font: '500 16px/1 var(--font-body)', whiteSpace: 'nowrap' }}>
            {rupeesOf(one.totalMinor)}
          </span>
        </Link>
      ))}

      {me !== null && <AccountCard account={me} />}

      <h2 style={{ ...display('clamp(28px,3vw,40px)'), marginTop: '56px' }}>Your addresses</h2>
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fill,minmax(230px,1fr))',
          gap: '12px',
          marginTop: '18px',
        }}
      >
        {saved.length === 0 && (
          <span style={{ color: 'var(--text-3)' }}>None saved yet. You add one at checkout.</span>
        )}
        {saved.map((one) => (
          <div
            key={one.address}
            data-saved-address=""
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: '6px',
              padding: '16px',
              border: '1px solid var(--line-strong)',
              background: 'var(--surface)',
            }}
          >
            <span
              style={{
                font: '500 10.5px/1 var(--font-body)',
                letterSpacing: 'var(--track-label)',
                textTransform: 'uppercase',
                color: 'var(--text-3)',
              }}
            >
              {one.label ?? 'Address'}
            </span>
            <span style={{ font: '500 15.5px/1.3 var(--font-body)', overflowWrap: 'anywhere' }}>
              {one.words?.name ?? stateName(one.stateCode)}
            </span>
            <span
              style={{
                font: '400 14px/1.55 var(--font-body)',
                color: 'var(--text-2)',
                overflowWrap: 'anywhere',
              }}
            >
              {one.words === null ? `Pincode ${one.pincode}` : addressLines(one)}
            </span>
            {one.words !== null && (
              <span style={{ font: '400 13px/1.3 var(--font-body)', color: 'var(--text-3)' }}>
                {one.words.phone}
              </span>
            )}
            <button
              type="button"
              onClick={() =>
                void removeAddress(one.address)
                  .then(load)
                  .catch((error: unknown) => {
                    setProblem(wordsOf(error));
                  })
              }
              style={{
                alignSelf: 'flex-start',
                marginTop: '6px',
                padding: '0 0 3px',
                border: 0,
                borderBottom: '1px solid var(--line-strong)',
                background: 'none',
                font: '400 13px/1 var(--font-body)',
                color: 'var(--text-2)',
                cursor: 'pointer',
              }}
            >
              Remove
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}

/**
 * Account.dc.html?view=order (README §8, 19), and Checkout.dc.html's "Order placed" (17) when it is
 * opened straight after the order is placed.
 */
export function OrderPage({ order, placed }: { order: string; placed: boolean }) {
  const { state } = useBuyer();
  const [one, setOne] = useState<BuyerOrder | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    if (state.kind !== 'signed-in') return;
    void readOrder(order)
      .then(setOne)
      .catch((error: unknown) => {
        setProblem(wordsOf(error));
      });
  }, [order, state.kind]);

  if (state.kind === 'signed-out') return <SignedOut />;
  if (one === null) {
    return (
      <div style={{ ...page, color: problem === null ? 'var(--text-3)' : 'var(--danger)' }}>
        {problem ?? 'Opening your order…'}
      </div>
    );
  }
  const delivered = one.timeline.find((entry) => entry.kind === 'delivered');
  const headline =
    one.state === 'cancelled'
      ? 'This order was cancelled.'
      : one.state === 'delivered' || one.state === 'closed'
        ? `Delivered on ${date(delivered?.occurredAt ?? null)}.`
        : placed
          ? 'It’s yours.'
          : 'On its way to you.';
  return (
    <div data-screen-label={placed ? 'Order placed' : 'Order'} style={page}>
      <Link href="/account" style={{ font: '500 13.5px/1 var(--font-body)' }}>
        ← Your orders
      </Link>
      <div style={{ display: 'flex', flexDirection: 'column', gap: '14px', margin: '28px 0 32px' }}>
        <span style={{ ...label, color: 'var(--brand)', overflowWrap: 'anywhere' }}>
          {placed ? 'Order placed' : 'Order'} · {one.order}
        </span>
        <h1 data-order-headline style={display('clamp(40px,5.6vw,80px)')}>
          {placed && one.state !== 'cancelled' ? (
            <>
              Thank you. <i style={{ fontWeight: 400 }}>{headline}</i>
            </>
          ) : (
            headline
          )}
        </h1>
        {one.state !== 'cancelled' && (
          <span
            style={{
              alignSelf: 'flex-start',
              padding: '8px 12px',
              background: 'var(--trust-bg)',
              color: 'var(--trust)',
              font: '500 13.5px/1.4 var(--font-body)',
            }}
          >
            {one.promise.text}
          </span>
        )}
        {one.isSample && (
          <span style={{ font: '400 12.5px/1.4 var(--font-body)', color: 'var(--text-3)' }}>
            A test order: nothing here is real.
          </span>
        )}
      </div>
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          gap: 'clamp(32px,5vw,72px)',
          alignItems: 'flex-start',
        }}
      >
        <div style={{ flex: '1.4 1 420px', minWidth: 0 }}>
          <span style={label}>What has happened</span>
          <ol style={{ listStyle: 'none', margin: '14px 0 0', padding: 0 }}>
            {one.timeline.map((entry, index) => (
              <li
                key={`${entry.kind}-${String(index)}`}
                style={{
                  display: 'grid',
                  gridTemplateColumns: '14px minmax(0,1fr)',
                  gap: '14px',
                  padding: '12px 0',
                  borderTop: '1px solid var(--line)',
                  opacity: entry.confidence === 'expected' ? 0.55 : 1,
                }}
              >
                <span
                  style={{
                    width: '9px',
                    height: '9px',
                    marginTop: '6px',
                    borderRadius: '50%',
                    background:
                      entry.confidence === 'expected' ? 'var(--line-strong)' : 'var(--trust)',
                  }}
                />
                <span style={{ display: 'flex', flexDirection: 'column', gap: '3px' }}>
                  <span style={{ font: '500 14.5px/1.4 var(--font-body)' }}>
                    {ENTRY_WORDS[entry.kind] ?? entry.kind}
                  </span>
                  <span style={{ font: '400 13px/1.4 var(--font-body)', color: 'var(--text-3)' }}>
                    {entry.confidence === 'expected' && entry.expectedOn !== null
                      ? `By ${date(entry.expectedOn)}`
                      : date(entry.occurredAt)}
                  </span>
                </span>
              </li>
            ))}
          </ol>
          {one.state === 'cancelled' && one.cancelReason !== null && (
            <p style={{ font: '400 14px/1.6 var(--font-body)', color: 'var(--text-2)' }}>
              {one.cancelReason === 'ORDER.LATE_CAPTURE_REFUND'
                ? `Your payment arrived after the pieces had found another buyer, so it is being refunded in full, ${rupeesOf(one.totalMinor)}, to the account you paid from.`
                : one.payment.state === 'refunded' || one.payment.state === 'partly_refunded'
                  ? `${rupeesOf(one.payment.refundedMinor)} has been refunded to the account you paid from.`
                  : one.cancelReason === 'ORDER.PAYMENT_FAILED'
                    ? 'It wasn’t paid for, so its pieces went back to the gallery. You have not been charged.'
                    : 'You have not been charged.'}
            </p>
          )}
          {one.state === 'placed' && one.payment.state === 'failed' && (
            <p style={{ font: '400 14px/1.6 var(--font-body)', color: 'var(--text-2)' }}>
              Your payment didn’t go through, and you have not been charged. Its pieces are back in{' '}
              <Link href="/bag">your bag</Link> if you’d like to try again.
            </p>
          )}
          {one.state === 'placed' && one.payment.state === 'paying' && (
            <p style={{ font: '400 14px/1.6 var(--font-body)', color: 'var(--text-2)' }}>
              We’re waiting for your bank to confirm your payment. Your pieces stay held while it
              does.
            </p>
          )}
        </div>
        <aside
          style={{
            flex: '1 1 300px',
            maxWidth: '440px',
            minWidth: 0,
            display: 'flex',
            flexDirection: 'column',
            gap: '14px',
            padding: '22px',
            border: '1px solid var(--line)',
            background: 'var(--surface)',
          }}
        >
          {one.lines.map((line) => (
            <div
              key={line.lineNo}
              style={{
                display: 'grid',
                gridTemplateColumns: '64px minmax(0,1fr) auto',
                gap: '14px',
              }}
            >
              <div style={{ position: 'relative', aspectRatio: '4/5' }}>
                <Photo picture={line.card?.picture ?? null} wanted={160} alt="" />
              </div>
              {line.card === null ? (
                <span style={{ font: '500 14.5px/1.35 var(--font-body)' }}>A piece</span>
              ) : (
                <Link
                  href={`/pieces/${line.card.slug}`}
                  style={{ font: '500 14.5px/1.35 var(--font-body)', overflowWrap: 'anywhere' }}
                >
                  {line.card.title}
                </Link>
              )}
              <span style={{ font: '500 14.5px/1.35 var(--font-body)', whiteSpace: 'nowrap' }}>
                {rupeesOf(line.priceMinor)}
              </span>
            </div>
          ))}
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'baseline',
              paddingTop: '14px',
              borderTop: '1px solid var(--line)',
            }}
          >
            <span style={label}>Total</span>
            <span style={{ font: '500 28px/1 var(--font-display)' }}>
              {rupeesOf(one.totalMinor)}
            </span>
          </div>
          <ReturnPanel one={one} />
        </aside>
      </div>
    </div>
  );
}

/** F-14's window: seven days from the latest delivery the courier scanned. */
export function returnWindow(one: BuyerOrder): Date | null {
  const delivered = one.timeline
    .filter((entry) => entry.kind === 'delivered')
    .map((entry) => new Date(entry.occurredAt).getTime());
  if (delivered.length === 0) return null;
  return new Date(Math.max(...delivered) + 7 * 24 * 60 * 60 * 1000);
}

/** Account.dc.html's return block on one order: open until a day, or why it is not. */
function ReturnPanel({ one }: { one: BuyerOrder }) {
  const until = returnWindow(one);
  const open = until !== null && until.getTime() > Date.now() && one.state !== 'cancelled';
  const asked = one.returns.length;
  if (open) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
        <Link
          href={`/account/orders/${one.order}/return`}
          className="ink-button"
          style={{
            minHeight: '52px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            border: '1px solid var(--text)',
            color: 'var(--text)',
            font: '500 12px/1 var(--font-body)',
            letterSpacing: 'var(--track-label)',
            textTransform: 'uppercase',
          }}
        >
          {asked > 0 ? 'Your return' : 'Request a return'}
        </Link>
        <span style={{ font: '400 12.5px/1.5 var(--font-body)', color: 'var(--text-3)' }}>
          Open until {date(until.toISOString())}.
        </span>
      </div>
    );
  }
  return (
    <span style={{ font: '400 13px/1.5 var(--font-body)', color: 'var(--text-3)' }}>
      {until === null
        ? 'Returns open for 7 days once it’s delivered.'
        : `The 7-day return window closed on ${date(until.toISOString())}.`}
    </span>
  );
}
