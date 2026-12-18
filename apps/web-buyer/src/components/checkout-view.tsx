'use client';

import type { BuyerAddress, BuyerBag, BuyerOrder, BuyerQuote } from '@kalakar/contracts/buyer';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState, type CSSProperties, type SyntheticEvent } from 'react';
import { addressLines } from '../lib/address';
import { rupees } from '../lib/format';
import {
  BAG_CHANGED,
  abandonPayment,
  addToBag,
  addresses as readAddresses,
  order as readOrder,
  pay,
  placeOrder,
  quote,
  readAccount,
  readBag,
  rupeesOf,
  saveAddress,
  wordsOf,
} from '../lib/shop';
import { STATES, stateName } from '../lib/states';
import { useBuyer } from './buyer-session';
import { Photo } from './picture';

const label: CSSProperties = {
  font: '500 11px/1 var(--font-body)',
  letterSpacing: 'var(--track-label)',
  textTransform: 'uppercase',
  color: 'var(--text-2)',
};
const field: CSSProperties = {
  height: '48px',
  boxSizing: 'border-box',
  padding: '0 14px',
  border: '1px solid var(--line-strong)',
  background: 'var(--bg)',
  font: '400 15px/1 var(--font-body)',
  color: 'var(--text)',
  outline: 'none',
  width: '100%',
};
const h2: CSSProperties = {
  margin: '3px 0 0',
  font: '500 24px/1.15 var(--font-display)',
  fontVariationSettings: 'var(--display-axes)',
};
const step = (done: boolean): CSSProperties => ({
  width: '30px',
  height: '30px',
  boxSizing: 'border-box',
  borderRadius: '50%',
  border: '1px solid var(--text)',
  background: done ? 'var(--text)' : 'none',
  color: done ? 'var(--bg)' : 'var(--text)',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  font: '500 12px/1 var(--font-code)',
});
const section = (first: boolean, faded: boolean): CSSProperties => ({
  display: 'grid',
  gridTemplateColumns: '36px minmax(0,1fr)',
  gap: '16px',
  padding: '26px 0',
  borderTop: first ? '1px solid var(--text)' : '1px solid var(--line)',
  opacity: faded ? 0.45 : 1,
});

interface Draft {
  name: string;
  phone: string;
  line1: string;
  line2: string;
  city: string;
  pincode: string;
  stateCode: string;
}
const EMPTY: Draft = {
  name: '',
  phone: '',
  line1: '',
  line2: '',
  city: '',
  pincode: '',
  stateCode: '',
};

/** What is wrong with a new address, field by field, before it is sent. */
function problemsOf(draft: Draft): Partial<Record<keyof Draft, string>> {
  const out: Partial<Record<keyof Draft, string>> = {};
  if (draft.name.trim() === '') out.name = 'Who should we deliver to?';
  if (!/^[6-9][0-9]{9}$/.test(draft.phone))
    out.phone = 'A 10-digit mobile number, for the courier.';
  if (draft.line1.trim() === '') out.line1 = 'The house, street or building.';
  if (draft.city.trim() === '') out.city = 'The town or city.';
  if (!/^[1-9][0-9]{5}$/.test(draft.pincode)) out.pincode = 'Pincodes have 6 digits.';
  if (draft.stateCode === '') out.stateCode = 'Choose the state.';
  return out;
}

const wait = (ms: number) =>
  new Promise<void>((done) => {
    setTimeout(done, ms);
  });
const clockOf = (ms: number) =>
  `${Math.floor(ms / 60_000).toString()}:${(Math.floor(ms / 1000) % 60).toString().padStart(2, '0')}`;

/**
 * Checkout.dc.html (README §8, 16): sign in, choose where it goes and read its delivery promise,
 * then pay (decisions 0096, 0097). "Pay" places the order and begins payment, so no hold runs out
 * while the buyer pays; the browser goes to the gateway's window, or its stand-in's page, and comes
 * back here (`?paying=<order>`) to wait for the answer: paid, failed (the pieces held again), or
 * paid too late and refunded.
 */
export function CheckoutView() {
  const { state } = useBuyer();
  const router = useRouter();
  const signedIn = state.kind === 'signed-in';
  const [bag, setBag] = useState<BuyerBag | null>(null);
  const [addressLabel, setAddressLabel] = useState<'Home' | 'Office' | null>(null);
  const [saved, setSaved] = useState<BuyerAddress[]>([]);
  const [chosen, setChosen] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [tried, setTried] = useState(false);
  const [promise, setPromise] = useState<BuyerQuote | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** Checkout.dc.html's phases; placed is the order page's (`?placed=1`). */
  const [phase, setPhase] = useState<'form' | 'paying' | 'failed' | 'late'>('form');
  const [waitingFor, setWaitingFor] = useState<BuyerOrder | null>(null);
  /** An order placed here whose payment could not begin: tried again, not placed again. */
  const [unpaid, setUnpaid] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const tick = setInterval(() => {
      setNow(Date.now());
    }, 1000);
    return () => {
      clearInterval(tick);
    };
  }, []);

  const load = useCallback(async () => {
    if (state.kind === 'unknown') return;
    try {
      setBag(await readBag(state.kind === 'signed-in'));
      if (state.kind === 'signed-in') {
        const found = await readAddresses();
        setSaved(found);
        setChosen((was) => was ?? found[0]?.address ?? null);
        if (found.length === 0) {
          setAdding(true);
          // A first address is most often the buyer's own: their Google name to start from (0101).
          const { name } = await readAccount().catch(() => ({ name: null }));
          if (name !== null) setDraft((was) => (was.name === '' ? { ...was, name } : was));
        }
      }
    } catch (error) {
      setProblem(wordsOf(error));
    }
  }, [state.kind]);
  useEffect(() => {
    const listen = () => {
      void load();
    };
    listen();
    addEventListener(BAG_CHANGED, listen);
    return () => {
      removeEventListener(BAG_CHANGED, listen);
    };
  }, [load]);

  const live = (bag?.lines ?? []).filter(
    (line) => line.heldUntil !== null && new Date(line.heldUntil).getTime() > Date.now(),
  );
  const total = live.reduce((sum, line) => sum + (line.card?.priceRupees ?? 0), 0);
  const where = saved.find((one) => one.address === chosen) ?? null;
  const liveKey = live.map((line) => line.listing).join(',');

  useEffect(() => {
    setPromise(null);
    if (where === null || liveKey === '') return;
    let current = true;
    void quote(where.pincode, liveKey.split(','))
      .then((answer) => {
        if (current) setPromise(answer);
      })
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, [where, liveKey]);

  const add = async (event: SyntheticEvent) => {
    event.preventDefault();
    setTried(true);
    if (Object.keys(problemsOf(draft)).length > 0) return;
    setBusy(true);
    try {
      const made = await saveAddress({
        label: addressLabel,
        name: draft.name,
        phone: draft.phone,
        line1: draft.line1,
        line2: draft.line2.trim() === '' ? null : draft.line2,
        city: draft.city,
        pincode: draft.pincode,
        stateCode: draft.stateCode,
      });
      setSaved((was) => [made, ...was]);
      setChosen(made.address);
      setAdding(false);
      setDraft(EMPTY);
      setAddressLabel(null);
      setTried(false);
      setProblem(null);
    } catch (error) {
      setProblem(wordsOf(error));
    } finally {
      setBusy(false);
    }
  };

  const place = async () => {
    if (chosen === null) return;
    setBusy(true);
    setProblem(null);
    try {
      const ref = unpaid ?? (await placeOrder(chosen)).order;
      setUnpaid(ref);
      const begun = await pay(ref);
      window.location.assign(begun.url);
    } catch (error) {
      setProblem(wordsOf(error));
      setUnpaid(null);
      void load();
      setBusy(false);
    }
  };

  // Back from the gateway: wait for its answer, as SVC-10 hears it.
  useEffect(() => {
    if (state.kind !== 'signed-in') return;
    const given = new URLSearchParams(window.location.search);
    const ref = given.get('paying');
    if (ref === null || !/^order_[0-9A-HJKMNP-TV-Z]{26}$/.test(ref)) return;
    const run = { stopped: false };
    const active = () => !run.stopped;
    setPhase('paying');
    void (async () => {
      if (given.get('closed') === '1') await abandonPayment(ref).catch(() => undefined);
      while (active()) {
        const found = await readOrder(ref).catch(() => null);
        if (found !== null) {
          setWaitingFor(found);
          if (
            found.payment.state === 'paid' ||
            (found.state !== 'placed' && found.state !== 'cancelled')
          ) {
            router.replace(`/account/orders/${ref}?placed=1`);
            return;
          }
          if (found.state === 'cancelled' && found.cancelReason === 'ORDER.LATE_CAPTURE_REFUND') {
            setPhase('late');
            return;
          }
          if (found.payment.state === 'failed' || found.state === 'cancelled') {
            // The pieces come back to the bag a moment after the failure: hold each again.
            for (let i = 0; i < 30 && active(); i += 1) {
              const back = await readBag(true).catch(() => null);
              if (back !== null && back.lines.length > 0) {
                for (const line of back.lines) {
                  if (line.heldUntil === null || new Date(line.heldUntil).getTime() <= Date.now()) {
                    await addToBag(line.listing, true).catch(() => undefined);
                  }
                }
                break;
              }
              await wait(1000);
            }
            await load();
            setPhase('failed');
            return;
          }
        }
        await wait(1500);
      }
    })();
    return () => {
      run.stopped = true;
    };
  }, [state.kind, router, load]);

  const errors = tried ? problemsOf(draft) : {};
  const canPlace =
    signedIn && where !== null && live.length > 0 && promise?.outcome === 'promised' && !busy;
  const input = (
    key: keyof Draft,
    id: string,
    text: string,
    extra: Partial<CSSProperties> = {},
  ) => (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '7px', ...extra }}>
      <label htmlFor={id} style={label}>
        {text}
      </label>
      <input
        id={id}
        value={draft[key]}
        onChange={(event) => {
          setDraft({ ...draft, [key]: event.target.value });
        }}
        aria-invalid={errors[key] !== undefined}
        style={{
          ...field,
          borderColor: errors[key] === undefined ? 'var(--line-strong)' : 'var(--danger)',
        }}
        {...(key === 'pincode' || key === 'phone' ? { inputMode: 'numeric' as const } : {})}
      />
      {errors[key] !== undefined && (
        <span style={{ font: '400 12.5px/1.4 var(--font-body)', color: 'var(--danger)' }}>
          {errors[key]}
        </span>
      )}
    </div>
  );

  const holdLeft = live.reduce(
    (least, line) => Math.min(least, new Date(line.heldUntil ?? 0).getTime() - now),
    15 * 60_000,
  );
  const holdLine =
    live.length > 0 && holdLeft > 0
      ? `Held for you · ${clockOf(holdLeft)}`
      : 'Hold ended · still available';
  const eyebrow: CSSProperties = {
    font: '500 11px/1 var(--font-body)',
    letterSpacing: 'var(--track-label)',
    textTransform: 'uppercase',
  };

  if (phase === 'late' && waitingFor !== null) {
    const refunded = waitingFor.timeline.find(
      (entry) => entry.kind === 'refunded' || entry.kind === 'cancelled',
    );
    const titles = waitingFor.lines.map((line) => line.card?.title ?? 'piece');
    const what =
      titles.length === 1 ? `the ${(titles[0] ?? 'piece').toLowerCase()}` : 'your pieces';
    const cell = (name: string, value: string, code = false) => (
      <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
        <span style={{ ...eyebrow, fontSize: '10.5px', color: 'var(--text-3)' }}>{name}</span>
        <span
          style={{
            font: code ? '400 14px/1.4 var(--font-code)' : '400 15px/1.4 var(--font-body)',
            overflowWrap: 'anywhere',
          }}
        >
          {value}
        </span>
      </div>
    );
    return (
      <section
        data-screen-label="Paid after release"
        style={{
          maxWidth: '880px',
          margin: '0 auto',
          padding: 'clamp(36px,5vw,72px) var(--gutter) clamp(72px,9vw,120px)',
          display: 'flex',
          flexDirection: 'column',
          gap: '24px',
        }}
      >
        <span style={{ ...eyebrow, color: 'var(--danger)' }}>Payment refunded</span>
        <h1
          style={{
            margin: 0,
            font: '500 clamp(44px,6vw,88px)/.98 var(--font-display)',
            fontVariationSettings: 'var(--display-axes)',
            letterSpacing: '-.02em',
            textWrap: 'balance',
          }}
        >
          Your payment arrived <i style={{ fontWeight: 400 }}>a moment too late.</i>
        </h1>
        <p
          style={{
            margin: 0,
            maxWidth: '620px',
            font: '400 clamp(16px,1.3vw,18px)/1.65 var(--font-body)',
            color: 'var(--text-2)',
            textWrap: 'pretty',
          }}
        >
          Your payment didn’t go through at first, and by the time your bank confirmed it {what} had
          found another buyer. We’ve started an automatic refund of{' '}
          {rupeesOf(waitingFor.totalMinor)} to the account you paid from. You don’t need to do
          anything.
        </p>
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit,minmax(180px,1fr))',
            gap: '18px',
            padding: '22px',
            background: 'var(--surface)',
            border: '1px solid var(--line)',
          }}
        >
          {cell('Refund', rupeesOf(waitingFor.totalMinor))}
          {cell(
            'Started',
            refunded === undefined
              ? 'Automatically'
              : `${new Date(refunded.occurredAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}, automatically`,
          )}
          {cell('Going back to', 'The account you paid from')}
          {cell('Reference', waitingFor.order, true)}
        </div>
        <p
          style={{
            margin: 0,
            maxWidth: '620px',
            font: '400 15px/1.6 var(--font-body)',
            color: 'var(--text-3)',
            textWrap: 'pretty',
          }}
        >
          We’re sorry. Each piece is one of a kind, which now and then means the timing goes against
          you.
        </p>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '14px 28px' }}>
          <Link
            href="/crafts"
            style={{
              minHeight: '52px',
              display: 'flex',
              alignItems: 'center',
              padding: '0 26px',
              background: 'var(--text)',
              color: 'var(--bg)',
              ...eyebrow,
              fontSize: '12px',
              whiteSpace: 'nowrap',
            }}
          >
            See similar pieces
          </Link>
          <Link
            href="/bag"
            style={{
              whiteSpace: 'nowrap',
              paddingBottom: '4px',
              borderBottom: '1px solid currentColor',
              font: '500 14px/1 var(--font-body)',
            }}
          >
            Back to your bag →
          </Link>
        </div>
      </section>
    );
  }

  return (
    <div
      data-screen-label="Checkout"
      style={{
        maxWidth: 'var(--page-max)',
        margin: '0 auto',
        padding: 'clamp(28px,4vw,56px) var(--gutter) clamp(72px,9vw,120px)',
      }}
    >
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          justifyContent: 'space-between',
          alignItems: 'baseline',
          gap: '12px 24px',
          margin: '0 0 clamp(20px,3vw,32px)',
        }}
      >
        <h1
          style={{
            margin: 0,
            font: '500 clamp(40px,5vw,72px)/1 var(--font-display)',
            fontVariationSettings: 'var(--display-axes)',
            letterSpacing: '-.02em',
          }}
        >
          Checkout
        </h1>
        <Link href="/bag" style={{ whiteSpace: 'nowrap', font: '500 13.5px/1 var(--font-body)' }}>
          ← Back to bag
        </Link>
      </div>
      {problem !== null && (
        <div
          role="alert"
          style={{ marginBottom: '28px', padding: '18px 20px', background: 'var(--danger-bg)' }}
        >
          <span style={{ font: '400 14.5px/1.5 var(--font-body)', color: 'var(--danger)' }}>
            {problem}
          </span>
        </div>
      )}
      {phase === 'failed' && (
        <div
          role="alert"
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '14px 24px',
            marginBottom: '28px',
            padding: '18px 20px',
            background: 'var(--danger-bg)',
          }}
        >
          <div
            style={{ flex: '1 1 320px', display: 'flex', gap: '12px', alignItems: 'flex-start' }}
          >
            <span
              style={{
                flex: 'none',
                width: '20px',
                height: '20px',
                marginTop: '1px',
                borderRadius: '50%',
                border: '1.5px solid var(--danger)',
                color: 'var(--danger)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                font: '600 12px/1 var(--font-body)',
              }}
            >
              !
            </span>
            <span style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
              <span style={{ font: '500 15px/1.4 var(--font-body)', color: 'var(--danger)' }}>
                Payment didn’t go through.
              </span>
              <span
                style={{
                  font: '400 14px/1.5 var(--font-body)',
                  color: 'var(--text-2)',
                  textWrap: 'pretty',
                }}
              >
                {live.length > 0
                  ? `You haven’t been charged, and your pieces are still held for you · ${clockOf(Math.max(holdLeft, 0))}.`
                  : 'You haven’t been charged. Your pieces are back in your bag.'}
              </span>
            </span>
          </div>
          <button
            type="button"
            disabled={!canPlace}
            onClick={() => void place()}
            className="action-button"
            style={{
              minHeight: '48px',
              padding: '0 22px',
              border: 0,
              background: 'var(--action)',
              color: 'var(--on-action)',
              font: '500 11.5px/1 var(--font-body)',
              letterSpacing: 'var(--track-label)',
              textTransform: 'uppercase',
              whiteSpace: 'nowrap',
              cursor: canPlace ? 'pointer' : 'default',
            }}
          >
            Try again
          </button>
        </div>
      )}
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          gap: 'clamp(32px,5vw,72px)',
          alignItems: 'flex-start',
        }}
      >
        <div style={{ flex: '1.5 1 480px', minWidth: 0, display: 'flex', flexDirection: 'column' }}>
          <section style={section(true, false)}>
            <span style={step(signedIn)}>{signedIn ? '✓' : '1'}</span>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '14px', minWidth: 0 }}>
              <h2 style={h2}>Sign in</h2>
              {signedIn ? (
                <span style={{ font: '400 15px/1.5 var(--font-body)', color: 'var(--text-2)' }}>
                  You’re signed in with Google.
                </span>
              ) : (
                <>
                  <p
                    style={{
                      margin: 0,
                      maxWidth: '520px',
                      font: '400 15.5px/1.6 var(--font-body)',
                      color: 'var(--text-2)',
                      textWrap: 'pretty',
                    }}
                  >
                    Placing an order needs a signed-in buyer. Your bag stays exactly as it is.
                  </p>
                  <a
                    href={`/api/buyer/auth/google/start?${new URLSearchParams({ return: '/checkout' }).toString()}`}
                    style={{
                      alignSelf: 'flex-start',
                      minHeight: '54px',
                      display: 'flex',
                      alignItems: 'center',
                      padding: '0 22px',
                      border: '1px solid var(--text)',
                      background: 'var(--surface)',
                      color: 'var(--text)',
                      font: '500 14px/1 var(--font-body)',
                    }}
                  >
                    Continue with Google
                  </a>
                </>
              )}
            </div>
          </section>

          <section style={section(false, !signedIn)}>
            <span style={step(where !== null && !adding)}>2</span>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '16px', minWidth: 0 }}>
              <h2 style={h2}>Delivery</h2>
              {!signedIn && (
                <p
                  style={{
                    margin: 0,
                    font: '400 15px/1.5 var(--font-body)',
                    color: 'var(--text-3)',
                  }}
                >
                  Sign in to choose where it goes.
                </p>
              )}
              {signedIn && (
                <>
                  <div
                    role="radiogroup"
                    aria-label="Delivery address"
                    style={{
                      display: 'grid',
                      gridTemplateColumns: 'repeat(auto-fill,minmax(230px,1fr))',
                      gap: '12px',
                    }}
                  >
                    {saved.map((one) => {
                      const on = one.address === chosen;
                      return (
                        <button
                          key={one.address}
                          type="button"
                          role="radio"
                          aria-checked={on}
                          onClick={() => {
                            setChosen(one.address);
                          }}
                          style={{
                            display: 'flex',
                            flexDirection: 'column',
                            alignItems: 'flex-start',
                            gap: '6px',
                            padding: '16px',
                            textAlign: 'left',
                            border: `1px solid ${on ? 'var(--text)' : 'var(--line-strong)'}`,
                            boxShadow: on ? 'inset 0 0 0 1px var(--text)' : 'none',
                            background: 'var(--surface)',
                            cursor: 'pointer',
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
                            {one.label === null ? '' : one.label + ' · '}
                            {on ? 'Delivering here' : 'Saved address'}
                          </span>
                          <span
                            style={{
                              font: '500 15px/1.3 var(--font-body)',
                              overflowWrap: 'anywhere',
                            }}
                          >
                            {one.words?.name ?? stateName(one.stateCode)}
                          </span>
                          <span
                            style={{
                              font: '400 13.5px/1.5 var(--font-body)',
                              color: 'var(--text-2)',
                              overflowWrap: 'anywhere',
                            }}
                          >
                            {one.words === null ? `Pincode ${one.pincode}` : addressLines(one)}
                          </span>
                          {one.words !== null && (
                            <span
                              style={{
                                font: '400 13px/1.3 var(--font-body)',
                                color: 'var(--text-3)',
                              }}
                            >
                              {one.words.phone}
                            </span>
                          )}
                        </button>
                      );
                    })}
                    <button
                      type="button"
                      onClick={() => {
                        setAdding(!adding);
                      }}
                      style={{
                        minHeight: '132px',
                        border: `1px dashed ${adding ? 'var(--text)' : 'var(--line-strong)'}`,
                        background: 'none',
                        font: '400 14.5px/1.4 var(--font-body)',
                        color: 'var(--text)',
                        cursor: 'pointer',
                      }}
                    >
                      {adding ? 'Close the form' : '+ Deliver somewhere else'}
                    </button>
                  </div>
                  {adding && (
                    <form
                      onSubmit={(event) => void add(event)}
                      noValidate
                      style={{
                        display: 'grid',
                        gridTemplateColumns: 'repeat(auto-fit,minmax(220px,1fr))',
                        gap: '18px 16px',
                        padding: '20px',
                        background: 'var(--surface)',
                        border: '1px solid var(--line)',
                      }}
                    >
                      <div
                        style={{
                          display: 'flex',
                          flexDirection: 'column',
                          gap: '7px',
                          gridColumn: '1/-1',
                        }}
                      >
                        <label htmlFor="c-label" style={label}>
                          Address label (optional)
                        </label>
                        <select
                          id="c-label"
                          style={field}
                          value={addressLabel ?? ''}
                          onChange={(event) => {
                            const chosen = event.target.value;
                            setAddressLabel(
                              chosen === 'Home' || chosen === 'Office' ? chosen : null,
                            );
                          }}
                        >
                          <option value="">No label</option>
                          <option>Home</option>
                          <option>Office</option>
                        </select>
                      </div>
                      {input('name', 'c-name', 'Name')}
                      {input('phone', 'c-phone', 'Phone')}
                      {input('line1', 'c-l1', 'Address line 1', { gridColumn: '1/-1' })}
                      {input('line2', 'c-l2', 'Address line 2 (optional)', { gridColumn: '1/-1' })}
                      {input('city', 'c-city', 'City')}
                      {input('pincode', 'c-pin', 'Pincode')}
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '7px' }}>
                        <label htmlFor="c-state" style={label}>
                          State
                        </label>
                        <select
                          id="c-state"
                          value={draft.stateCode}
                          onChange={(event) => {
                            setDraft({ ...draft, stateCode: event.target.value });
                          }}
                          aria-invalid={errors.stateCode !== undefined}
                          style={{
                            ...field,
                            borderColor:
                              errors.stateCode === undefined
                                ? 'var(--line-strong)'
                                : 'var(--danger)',
                          }}
                        >
                          <option value="">Choose…</option>
                          {STATES.map((one) => (
                            <option key={one.code} value={one.code}>
                              {one.name}
                            </option>
                          ))}
                        </select>
                        {errors.stateCode !== undefined && (
                          <span
                            style={{
                              font: '400 12.5px/1.4 var(--font-body)',
                              color: 'var(--danger)',
                            }}
                          >
                            {errors.stateCode}
                          </span>
                        )}
                      </div>
                      <div style={{ gridColumn: '1/-1' }}>
                        <button
                          type="submit"
                          disabled={busy}
                          className="ink-button"
                          style={{
                            minHeight: '48px',
                            padding: '0 22px',
                            border: 0,
                            background: 'var(--text)',
                            color: 'var(--bg)',
                            font: '500 11.5px/1 var(--font-body)',
                            letterSpacing: 'var(--track-label)',
                            textTransform: 'uppercase',
                            cursor: 'pointer',
                          }}
                        >
                          Use this address
                        </button>
                      </div>
                    </form>
                  )}
                  {where !== null && !adding && promise !== null && (
                    <div
                      role="status"
                      style={{
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '8px',
                        padding: '16px 18px',
                        background:
                          promise.outcome === 'promised' ? 'var(--trust-bg)' : 'var(--danger-bg)',
                      }}
                    >
                      {promise.outcome === 'promised' ? (
                        <>
                          <span
                            style={{ font: '500 14px/1.4 var(--font-body)', color: 'var(--trust)' }}
                          >
                            We deliver to {where.pincode}.
                          </span>
                          <span data-promise style={{ font: '400 14px/1.5 var(--font-body)' }}>
                            {promise.text}
                          </span>
                        </>
                      ) : (
                        <span
                          style={{ font: '400 14px/1.5 var(--font-body)', color: 'var(--danger)' }}
                        >
                          {promise.outcome === 'unserviceable'
                            ? `We don’t deliver to ${where.pincode} yet. Choose another address.`
                            : `We can’t give a delivery date for ${where.pincode} yet.`}
                        </span>
                      )}
                    </div>
                  )}
                </>
              )}
            </div>
          </section>

          <section style={{ ...section(false, !signedIn), borderBottom: '1px solid var(--line)' }}>
            <span style={step(false)}>3</span>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '16px', minWidth: 0 }}>
              <h2 style={h2}>Payment</h2>
              <p
                style={{
                  margin: 0,
                  maxWidth: '520px',
                  font: '400 15.5px/1.6 var(--font-body)',
                  color: 'var(--text-2)',
                  textWrap: 'pretty',
                }}
              >
                Prepaid, through Razorpay: UPI, cards or netbanking. Your pieces stay held while you
                pay.
              </p>
              <button
                type="button"
                disabled={!canPlace}
                onClick={() => void place()}
                className="action-button"
                style={{
                  alignSelf: 'flex-start',
                  minHeight: '58px',
                  padding: '0 36px',
                  border: 0,
                  background: canPlace ? 'var(--action)' : 'var(--sunken)',
                  color: canPlace ? 'var(--on-action)' : 'var(--text-3)',
                  font: '500 12.5px/1 var(--font-body)',
                  letterSpacing: 'var(--track-label)',
                  textTransform: 'uppercase',
                  whiteSpace: 'nowrap',
                  cursor: canPlace ? 'pointer' : 'not-allowed',
                }}
              >
                Pay {rupees(total)}
              </button>
              <span style={{ font: '400 13px/1.5 var(--font-body)', color: 'var(--text-3)' }}>
                {signedIn
                  ? 'You’ll finish in Razorpay’s window, then come straight back here.'
                  : 'Sign in first, in step 1.'}
              </span>
            </div>
          </section>
        </div>

        <aside
          style={{
            flex: '1 1 320px',
            maxWidth: '440px',
            minWidth: 0,
            display: 'flex',
            flexDirection: 'column',
            gap: '16px',
            padding: '24px',
            background: 'var(--surface)',
            border: '1px solid var(--line)',
          }}
        >
          <span style={label}>Your order</span>
          {live.map((line) => (
            <div
              key={line.piece}
              style={{
                display: 'grid',
                gridTemplateColumns: '64px minmax(0,1fr) auto',
                gap: '14px',
              }}
            >
              <div style={{ position: 'relative', aspectRatio: '4/5' }}>
                <Photo picture={line.card?.picture ?? null} wanted={160} alt="" />
              </div>
              <span style={{ font: '500 14.5px/1.35 var(--font-body)', overflowWrap: 'anywhere' }}>
                {line.card?.title ?? 'This piece'}
              </span>
              <span style={{ font: '500 14.5px/1.35 var(--font-body)', whiteSpace: 'nowrap' }}>
                {line.card?.priceRupees === null || line.card?.priceRupees === undefined
                  ? ''
                  : rupees(line.card.priceRupees)}
              </span>
            </div>
          ))}
          {bag !== null && live.length === 0 && (
            <span style={{ font: '400 14px/1.5 var(--font-body)', color: 'var(--text-3)' }}>
              Nothing in your bag is held for you right now.{' '}
              <Link href="/bag">Back to your bag</Link>
            </span>
          )}
          {live.length > 0 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              <div style={{ height: '1.5px', background: 'var(--line)' }}>
                <div
                  style={{
                    height: '100%',
                    width: `${((Math.max(holdLeft, 0) / (15 * 60_000)) * 100).toFixed(2)}%`,
                    background: 'var(--action)',
                    transition: 'width 1s linear',
                  }}
                />
              </div>
              <span style={{ font: '400 12.5px/1.4 var(--font-code)', color: 'var(--text-2)' }}>
                {holdLine}
              </span>
            </div>
          )}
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
            <span
              style={{
                font: '500 32px/1 var(--font-display)',
                fontVariationSettings: 'var(--display-axes)',
              }}
            >
              {rupees(total)}
            </span>
          </div>
        </aside>
      </div>
      {phase === 'paying' && (
        <div
          role="dialog"
          aria-label="Waiting for payment"
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 200,
            background: 'var(--scrim)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 'var(--gutter)',
          }}
        >
          <div
            style={{
              width: 'min(440px,100%)',
              boxSizing: 'border-box',
              padding: '32px',
              background: 'var(--surface)',
              display: 'flex',
              flexDirection: 'column',
              gap: '18px',
              boxShadow: 'var(--shadow-lift)',
            }}
          >
            <span style={{ ...eyebrow, color: 'var(--text-3)' }}>Razorpay</span>
            <span
              style={{
                font: '500 30px/1.1 var(--font-display)',
                fontVariationSettings: 'var(--display-axes)',
              }}
            >
              Waiting for your payment…
            </span>
            <div style={{ height: '1.5px', background: 'var(--line)', overflow: 'hidden' }}>
              <div
                className="paying-bar"
                style={{ width: '40%', height: '100%', background: 'var(--action)' }}
              />
            </div>
            <p
              style={{
                margin: 0,
                font: '400 15px/1.6 var(--font-body)',
                color: 'var(--text-2)',
                textWrap: 'pretty',
              }}
            >
              We’re waiting for Razorpay to confirm your payment. Please don’t close this tab; your
              pieces stay held while you pay.
            </p>
            {waitingFor !== null && (
              <span style={{ font: '400 13px/1 var(--font-code)', color: 'var(--text-3)' }}>
                {rupeesOf(waitingFor.totalMinor)}
              </span>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
