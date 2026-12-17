'use client';

import type { BuyerBag, BuyerQuote } from '@kalakar/contracts/buyer';
import Link from 'next/link';
import { Fragment, useCallback, useEffect, useState, type SyntheticEvent } from 'react';
import { rupees } from '../lib/format';
import { BAG_CHANGED, addToBag, quote, readBag, removeFromBag, wordsOf } from '../lib/shop';
import { useBuyer } from './buyer-session';
import { Photo } from './picture';

const HOLD_MS = 15 * 60_000;
const left = (until: string | null, now: number) =>
  until === null ? 0 : Math.max(0, new Date(until).getTime() - now);
const clock = (ms: number) =>
  `${String(Math.floor(ms / 60_000))}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`;

const label = {
  font: '500 11px/1 var(--font-body)',
  letterSpacing: 'var(--track-label)',
  textTransform: 'uppercase',
  color: 'var(--text-2)',
} as const;
const quietLink = {
  padding: '0 0 3px',
  border: '0',
  borderBottom: '1px solid var(--line-strong)',
  background: 'none',
  font: '400 13.5px/1 var(--font-body)',
  color: 'var(--text-2)',
  cursor: 'pointer',
} as const;

/**
 * Cart.dc.html (README §8, 15): the calm hold. Each piece is held for fifteen minutes while the
 * buyer browses (DM-11); a hold that ended can be asked for again, and a piece someone else now has
 * says so. The pincode check asks ENG-04 for a lookup in the checkout's own words (decision 0096).
 */
export function BagView() {
  const { state } = useBuyer();
  const signedIn = state.kind === 'signed-in';
  const [bag, setBag] = useState<BuyerBag | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [pin, setPin] = useState('');
  const [asked, setAsked] = useState<{ pin: string; answer: BuyerQuote | 'bad' } | null>(null);

  const load = useCallback(async () => {
    if (state.kind === 'unknown') return;
    try {
      setBag(await readBag(state.kind === 'signed-in'));
      setProblem(null);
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
  useEffect(() => {
    const timer = setInterval(() => {
      setNow(Date.now());
    }, 1000);
    return () => {
      clearInterval(timer);
    };
  }, []);

  const rows = (bag?.lines ?? []).map((line) => {
    const ms = left(line.heldUntil, now);
    // Not this bag's any more, and not free: someone else holds it, or it found a home.
    const gone = ms === 0 && line.card?.availability !== 'available';
    return { line, ms, gone, held: ms > 0, expired: !gone && ms === 0 };
  });
  const live = rows.filter((row) => !row.gone);
  const total = live.reduce((sum, row) => sum + (row.line.card?.priceRupees ?? 0), 0);

  const act = async (work: () => Promise<void>) => {
    try {
      await work();
      setProblem(null);
    } catch (error) {
      setProblem(wordsOf(error));
      void load();
    }
  };

  const checkPin = async (event: SyntheticEvent) => {
    event.preventDefault();
    if (!/^[1-9][0-9]{5}$/.test(pin)) {
      setAsked({ pin, answer: 'bad' });
      return;
    }
    try {
      setAsked({
        pin,
        answer: await quote(
          pin,
          live.map((row) => row.line.listing),
        ),
      });
    } catch (error) {
      setProblem(wordsOf(error));
    }
  };

  if (bag === null) {
    return (
      <div style={{ padding: 'clamp(32px,5vw,72px) var(--gutter)', color: 'var(--text-3)' }}>
        {problem ?? 'Opening your bag…'}
      </div>
    );
  }

  if (rows.length === 0) {
    return (
      <div
        data-screen-label="Bag"
        style={{
          maxWidth: 'var(--page-max)',
          margin: '0 auto',
          padding: 'clamp(32px,5vw,72px) var(--gutter) clamp(80px,10vw,144px)',
        }}
      >
        <div
          style={{
            maxWidth: '780px',
            display: 'flex',
            flexDirection: 'column',
            gap: '22px',
            padding: 'clamp(24px,6vw,96px) 0',
          }}
        >
          <span style={{ ...label, color: 'var(--brand)' }}>Your bag</span>
          <h1
            style={{
              margin: '0',
              font: '500 clamp(48px,6.4vw,96px)/.96 var(--font-display)',
              fontVariationSettings: 'var(--display-axes)',
              letterSpacing: '-.025em',
            }}
          >
            Your bag is <i style={{ fontWeight: 400 }}>empty.</i>
          </h1>
          <p
            style={{
              margin: '0',
              maxWidth: '540px',
              font: '400 clamp(16px,1.3vw,18px)/1.65 var(--font-body)',
              color: 'var(--text-2)',
              textWrap: 'pretty',
            }}
          >
            Every piece on Kalakar is one of one. When you add one, we hold it for you for 15
            minutes, so you can keep looking without a race.
          </p>
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              gap: '14px 28px',
              paddingTop: '4px',
            }}
          >
            <Link
              href="/"
              className="ink-button"
              style={{
                minHeight: '52px',
                display: 'flex',
                alignItems: 'center',
                padding: '0 26px',
                background: 'var(--text)',
                color: 'var(--bg)',
                font: '500 12px/1 var(--font-body)',
                letterSpacing: 'var(--track-label)',
                textTransform: 'uppercase',
                whiteSpace: 'nowrap',
              }}
            >
              Begin the gallery walk
            </Link>
            <Link
              href="/search"
              style={{
                whiteSpace: 'nowrap',
                paddingBottom: '4px',
                borderBottom: '1px solid currentColor',
                font: '500 14px/1 var(--font-body)',
              }}
            >
              Newest pieces →
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const quoted = asked !== null && asked.answer !== 'bad' ? asked.answer : null;
  return (
    <div
      data-screen-label="Bag"
      style={{
        maxWidth: 'var(--page-max)',
        margin: '0 auto',
        padding: 'clamp(32px,5vw,72px) var(--gutter) clamp(80px,10vw,144px)',
      }}
    >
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
        <h1
          style={{
            margin: '0',
            font: '500 clamp(40px,5vw,72px)/1 var(--font-display)',
            fontVariationSettings: 'var(--display-axes)',
            letterSpacing: '-.02em',
          }}
        >
          Your bag
        </h1>
        <span style={{ font: '400 13.5px/1.5 var(--font-body)', color: 'var(--text-3)' }}>
          Each piece is held for you for 15 minutes while you browse.
        </span>
      </div>
      {problem !== null && (
        <p role="alert" style={{ margin: '16px 0 0', color: 'var(--danger)' }}>
          {problem}
        </p>
      )}
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          gap: 'clamp(32px,5vw,80px)',
          alignItems: 'flex-start',
        }}
      >
        <div style={{ flex: '1.6 1 480px', minWidth: 0, display: 'flex', flexDirection: 'column' }}>
          {rows.map(({ line, ms, gone, held, expired }) => {
            const card = line.card;
            const href = card === null ? '/search' : `/pieces/${card.slug}`;
            const title = card?.title ?? 'This piece';
            return (
              <div
                key={line.piece}
                data-bag-line={line.listing}
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'clamp(96px,12vw,148px) minmax(0,1fr)',
                  gap: 'clamp(16px,2.4vw,28px)',
                  padding: 'clamp(20px,2.6vw,32px) 0',
                  borderBottom: '1px solid var(--line)',
                }}
              >
                <Link
                  href={href}
                  aria-label={title}
                  style={{
                    position: 'relative',
                    display: 'block',
                    aspectRatio: '4/5',
                    opacity: gone ? 0.45 : 1,
                  }}
                >
                  <Photo picture={card?.picture ?? null} wanted={300} alt="" />
                </Link>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', minWidth: 0 }}>
                  <div
                    style={{
                      display: 'flex',
                      flexWrap: 'wrap',
                      justifyContent: 'space-between',
                      gap: '8px 16px',
                      alignItems: 'baseline',
                    }}
                  >
                    <div
                      style={{ display: 'flex', flexDirection: 'column', gap: '6px', minWidth: 0 }}
                    >
                      <span
                        style={{
                          font: '500 10.5px/1 var(--font-body)',
                          letterSpacing: 'var(--track-label)',
                          textTransform: 'uppercase',
                          color: 'var(--text-3)',
                        }}
                      >
                        {card?.craft?.name ?? ''}
                      </span>
                      <Link
                        href={href}
                        style={{
                          font: '500 clamp(19px,1.7vw,23px)/1.2 var(--font-display)',
                          fontVariationSettings: 'var(--display-axes)',
                          color: 'var(--text)',
                          textWrap: 'pretty',
                          overflowWrap: 'anywhere',
                        }}
                      >
                        {title}
                      </Link>
                      <span
                        style={{ font: '400 13.5px/1.3 var(--font-body)', color: 'var(--text-3)' }}
                      >
                        {card?.maker === null || card?.maker === undefined
                          ? 'Maker not shown'
                          : `${card.maker.name}${card.maker.village === null ? '' : ` · ${card.maker.village}`}`}
                      </span>
                    </div>
                    <span
                      style={{
                        font: '500 16px/1 var(--font-body)',
                        whiteSpace: 'nowrap',
                        color: gone ? 'var(--text-3)' : 'var(--text)',
                      }}
                    >
                      {card?.priceRupees === null || card?.priceRupees === undefined
                        ? ''
                        : rupees(card.priceRupees)}
                    </span>
                  </div>
                  {held && (
                    <div
                      style={{
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '8px',
                        maxWidth: '440px',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                        <div style={{ position: 'relative', flex: '1', height: '12px' }}>
                          <div
                            style={{
                              position: 'absolute',
                              left: 0,
                              right: 0,
                              top: '6px',
                              borderTop: '1px dashed var(--line-strong)',
                            }}
                          />
                          <div
                            style={{
                              position: 'absolute',
                              left: 0,
                              top: '5.25px',
                              height: '1.5px',
                              width: `${((ms / HOLD_MS) * 100).toFixed(2)}%`,
                              background: 'var(--action)',
                              transition: 'width 1s linear',
                            }}
                          />
                          <div
                            style={{
                              position: 'absolute',
                              top: '2.5px',
                              left: `${((ms / HOLD_MS) * 100).toFixed(2)}%`,
                              width: '7px',
                              height: '7px',
                              marginLeft: '-3.5px',
                              borderRadius: '50%',
                              background: 'var(--action)',
                              transition: 'left 1s linear',
                            }}
                          />
                        </div>
                        <span
                          data-hold-left
                          style={{
                            flex: 'none',
                            font: '400 13px/1 var(--font-code)',
                            color: 'var(--text)',
                          }}
                        >
                          {clock(ms)}
                        </span>
                      </div>
                      <span
                        style={{ font: '400 12.5px/1.45 var(--font-body)', color: 'var(--text-3)' }}
                      >
                        Held for you
                        {quoted?.outcome === 'promised'
                          ? ` · ${quoted.pieces.find((p) => p.listing === line.listing)?.text ?? quoted.text}`
                          : ''}
                      </span>
                    </div>
                  )}
                  {expired && (
                    <div
                      style={{
                        display: 'flex',
                        flexWrap: 'wrap',
                        alignItems: 'center',
                        gap: '8px 16px',
                      }}
                    >
                      <span
                        style={{ font: '400 13.5px/1.45 var(--font-body)', color: 'var(--text-2)' }}
                      >
                        Your hold ended, but it’s still here.
                      </span>
                      <button
                        type="button"
                        onClick={() => void act(() => addToBag(line.listing, signedIn))}
                        style={{
                          ...quietLink,
                          borderBottom: '1px solid var(--trust)',
                          font: '500 13.5px/1 var(--font-body)',
                          color: 'var(--trust)',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        Hold it again
                      </button>
                    </div>
                  )}
                  {gone && (
                    <div
                      role="status"
                      style={{
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '5px',
                        padding: '12px 14px',
                        background: 'var(--danger-bg)',
                      }}
                    >
                      <span
                        style={{ font: '500 13.5px/1.4 var(--font-body)', color: 'var(--danger)' }}
                      >
                        No longer available
                      </span>
                      <span
                        style={{
                          font: '400 13.5px/1.5 var(--font-body)',
                          color: 'var(--text-2)',
                          textWrap: 'pretty',
                        }}
                      >
                        {card?.availability === 'sold'
                          ? 'It found a home with someone else after your hold ended.'
                          : 'Someone else is holding it right now. If they don’t check out, it comes back.'}
                      </span>
                    </div>
                  )}
                  <div
                    style={{
                      display: 'flex',
                      flexWrap: 'wrap',
                      gap: '8px 22px',
                      marginTop: 'auto',
                    }}
                  >
                    <button
                      type="button"
                      onClick={() => void act(() => removeFromBag(line, signedIn))}
                      style={quietLink}
                    >
                      Remove
                    </button>
                    {gone && card?.craft !== null && card?.craft !== undefined && (
                      <Link
                        href={`/crafts/${card.craft.slug}`}
                        style={{
                          whiteSpace: 'nowrap',
                          paddingBottom: '3px',
                          borderBottom: '1px solid currentColor',
                          font: '500 13.5px/1 var(--font-body)',
                        }}
                      >
                        See similar pieces →
                      </Link>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        <aside
          style={{
            flex: '1 1 320px',
            maxWidth: '440px',
            minWidth: 0,
            position: 'sticky',
            top: '104px',
            display: 'flex',
            flexDirection: 'column',
            gap: '16px',
            paddingTop: 'clamp(20px,2.6vw,32px)',
          }}
        >
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: '16px',
              padding: '24px',
              background: 'var(--surface)',
              border: '1px solid var(--line)',
            }}
          >
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'baseline',
                gap: '16px',
              }}
            >
              <span style={label}>Total</span>
              <span
                data-bag-total
                style={{
                  font: '500 32px/1 var(--font-display)',
                  fontVariationSettings: 'var(--display-axes)',
                }}
              >
                {rupees(total)}
              </span>
            </div>
            <span style={{ font: '400 13px/1.5 var(--font-body)', color: 'var(--text-3)' }}>
              {live.length === 1
                ? 'One piece. There is only one of it.'
                : `${String(live.length)} pieces, each one of one.`}
            </span>
            {live.length < rows.length && (
              <span style={{ font: '400 13px/1.5 var(--font-body)', color: 'var(--danger)' }}>
                Pieces marked “no longer available” aren’t included.
              </span>
            )}
            {live.length > 0 ? (
              <Link
                href="/checkout"
                className="action-button"
                style={{
                  minHeight: '56px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  background: 'var(--action)',
                  color: 'var(--on-action)',
                  font: '500 12px/1 var(--font-body)',
                  letterSpacing: 'var(--track-label)',
                  textTransform: 'uppercase',
                  transition: 'background var(--dur-base) var(--ease-out)',
                }}
              >
                Checkout
              </Link>
            ) : (
              <span
                style={{
                  minHeight: '56px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  background: 'var(--sunken)',
                  color: 'var(--text-3)',
                  font: '500 12px/1 var(--font-body)',
                  letterSpacing: 'var(--track-label)',
                  textTransform: 'uppercase',
                }}
              >
                Checkout
              </span>
            )}
            <span
              style={{
                font: '400 12.5px/1.5 var(--font-body)',
                color: 'var(--text-3)',
                textWrap: 'pretty',
              }}
            >
              {signedIn
                ? 'You’re signed in.'
                : 'You’ll sign in with Google at checkout. Your bag comes with you.'}
            </span>
          </div>
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: '12px',
              padding: '22px 24px',
              border: '1px solid var(--line)',
            }}
          >
            <span style={label}>Check delivery</span>
            <form
              onSubmit={(event) => void checkPin(event)}
              style={{ display: 'flex', gap: '8px' }}
            >
              <input
                value={pin}
                onChange={(event) => {
                  setPin(event.target.value.replace(/\D/g, '').slice(0, 6));
                  setAsked(null);
                }}
                inputMode="numeric"
                maxLength={6}
                placeholder="6-digit pincode"
                aria-label="Pincode"
                className="pin-input"
                style={{
                  flex: '1',
                  minWidth: 0,
                  height: '46px',
                  boxSizing: 'border-box',
                  padding: '0 14px',
                  border: '1px solid var(--line-strong)',
                  background: 'var(--surface)',
                  font: '400 15px/1 var(--font-code)',
                  letterSpacing: '.08em',
                  outline: 'none',
                }}
              />
              <button
                type="submit"
                style={{
                  flex: 'none',
                  height: '46px',
                  padding: '0 18px',
                  border: '1px solid var(--text)',
                  background: 'none',
                  font: '500 11.5px/1 var(--font-body)',
                  letterSpacing: 'var(--track-label)',
                  textTransform: 'uppercase',
                  cursor: 'pointer',
                }}
              >
                Check
              </button>
            </form>
            {asked !== null && (
              <PinAnswer
                pin={asked.pin}
                answer={asked.answer}
                titles={new Map(live.map((row) => [row.line.listing, row.line.card?.title ?? '']))}
              />
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}

function PinAnswer({
  pin,
  answer,
  titles,
}: {
  pin: string;
  answer: BuyerQuote | 'bad';
  titles: Map<string, string>;
}) {
  const danger = {
    font: '400 13.5px/1.5 var(--font-body)',
    color: 'var(--danger)',
    textWrap: 'pretty',
  } as const;
  if (answer === 'bad')
    return (
      <span role="status" style={danger}>
        Pincodes have 6 digits.
      </span>
    );
  if (answer.outcome === 'unserviceable') {
    return (
      <span role="status" style={danger}>
        We don’t deliver to {pin} yet. Your bag stays as it is; try another address.
      </span>
    );
  }
  if (answer.outcome === 'unknown') {
    return (
      <span role="status" style={danger}>
        We can’t check delivery to {pin} yet. Your bag stays as it is.
      </span>
    );
  }
  return (
    <div role="status" style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
      <span
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: '8px',
          font: '500 14px/1.4 var(--font-body)',
          color: 'var(--trust)',
        }}
      >
        <span style={{ font: '600 13px/1 system-ui,sans-serif' }}>✓</span>We deliver to {pin}.
      </span>
      <span style={{ font: '400 13px/1.4 var(--font-body)', color: 'var(--text-2)' }}>
        {answer.text}
      </span>
      {answer.pieces.map((piece) => (
        <Fragment key={piece.listing}>
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: '3px',
              paddingTop: '10px',
              borderTop: '1px solid var(--line)',
            }}
          >
            <span style={{ font: '500 13.5px/1.3 var(--font-body)' }}>
              {titles.get(piece.listing) ?? ''}
            </span>
            {piece.text !== null && (
              <span style={{ font: '400 13px/1.4 var(--font-body)', color: 'var(--text-2)' }}>
                {piece.text}
              </span>
            )}
          </div>
        </Fragment>
      ))}
    </div>
  );
}
