'use client';

import type { BuyerOrder } from '@kalakar/contracts/buyer';
import Link from 'next/link';
import { useEffect, useState, type CSSProperties, type SyntheticEvent } from 'react';
import { date } from '../lib/format';
import { order as readOrder, requestReturn, rupeesOf, wordsOf } from '../lib/shop';
import { returnWindow } from './account-view';
import { useBuyer } from './buyer-session';
import { Photo } from './picture';

type Claim = BuyerOrder['returns'][number]['claim'];

const label: CSSProperties = {
  padding: '0 0 12px',
  font: '500 11px/1 var(--font-body)',
  letterSpacing: 'var(--track-label)',
  textTransform: 'uppercase',
  color: 'var(--text-2)',
};
const h1: CSSProperties = {
  margin: 0,
  font: '500 clamp(40px,5vw,72px)/1 var(--font-display)',
  fontVariationSettings: 'var(--display-axes)',
  letterSpacing: '-.02em',
  textWrap: 'balance',
};
const lead: CSSProperties = {
  margin: 0,
  maxWidth: '600px',
  font: '400 16.5px/1.65 var(--font-body)',
  color: 'var(--text-2)',
  textWrap: 'pretty',
};

/**
 * The design's four reasons (Account.dc.html), in F-14's words: damage in transit and a piece not as
 * described are taken back; natural variation and a changed mind may be asked, and a person reads
 * every request, but DM-12's policy declines them (decision 0100).
 */
const REASONS: readonly (readonly [Claim, string, string])[] = [
  [
    'RET.DAMAGED_IN_TRANSIT',
    'Damaged in transit',
    'Keep the packaging if you can; it helps us with the courier.',
  ],
  ['RET.MISDESCRIBED', 'Not as described', 'Tell us what was different from its page.'],
  [
    'RET.NATURAL_VARIATION',
    'Natural variation of a handmade piece',
    'Handmade pieces vary, and that is part of what you bought, so we can’t take a piece back for it. A person reads every request all the same.',
  ],
  [
    'RET.CHANGED_MIND',
    'Changed my mind',
    'We take back pieces damaged in transit or not as described. A person reads every request all the same.',
  ],
];
const reasonOf = (claim: Claim) => REASONS.find(([code]) => code === claim)?.[1] ?? claim;

/** Account.dc.html?view=return (README §8, 20): one piece back, with the reason that fits. */
export function ReturnView({ order }: { order: string }) {
  const { state } = useBuyer();
  const [one, setOne] = useState<BuyerOrder | null>(null);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [note, setNote] = useState('');
  const [claim, setClaim] = useState<Claim | null>(null);
  const [tried, setTried] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (state.kind !== 'signed-in') return;
    void readOrder(order)
      .then((found) => {
        setOne(found);
        if (found.lines.length === 1) setChosen(new Set([found.lines[0]?.piece ?? '']));
      })
      .catch((error: unknown) => {
        setProblem(wordsOf(error));
      });
  }, [order, state.kind]);

  if (one === null) {
    return (
      <div style={{ padding: 'clamp(28px,4vw,56px) var(--gutter)', color: 'var(--text-3)' }}>
        {problem ??
          (state.kind === 'signed-out' ? 'Sign in to return a piece.' : 'Opening your order…')}
      </div>
    );
  }

  const until = returnWindow(one);
  const open = until !== null && until.getTime() > Date.now();
  const asked = one.returns;
  const orderHref = `/account/orders/${one.order}`;

  const submit = async (event: SyntheticEvent) => {
    event.preventDefault();
    setTried(true);
    if (chosen.size === 0 || claim === null) return;
    setBusy(true);
    setProblem(null);
    try {
      let latest = one;
      for (const piece of chosen)
        latest = await requestReturn({
          order: one.order,
          piece,
          claim,
          ...(one.sampleNotes && note.trim() !== '' ? { note: note.trim() } : {}),
        });
      setNote('');
      setOne(latest);
      scrollTo(0, 0);
    } catch (error) {
      setProblem(wordsOf(error));
    } finally {
      setBusy(false);
    }
  };

  const page: CSSProperties = {
    maxWidth: 'var(--page-max)',
    margin: '0 auto',
    padding: 'clamp(28px,4vw,56px) var(--gutter) clamp(72px,9vw,120px)',
  };

  if (asked.length > 0) {
    const first = asked[0];
    const line = one.lines.find((l) => l.piece === first?.piece);
    const stage = first?.state === 'received' ? 1 : first?.state === 'refunded' ? 2 : 0;
    const head =
      first?.state === 'declined'
        ? 'We can’t take this one back.'
        : stage === 1
          ? 'We have it back.'
          : stage === 2
            ? 'Refunded.'
            : 'Return requested.';
    const words =
      first?.state === 'declined'
        ? (first.reasoning ?? 'A person read your request.')
        : stage === 1
          ? `It reached our hub on ${date(first?.receivedAt ?? null)} and has been checked. Your refund follows once its credit note is issued.`
          : 'A person will read your request and tell you how to send it back. Keep its tag on; we check it when it reaches our hub.';
    const steps = ['Return requested', 'Return received', 'Refunded'];
    const dates = [first?.requestedAt ?? null, first?.receivedAt ?? null, null];
    return (
      <div style={page}>
        <div
          data-screen-label="Return request"
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: 'clamp(22px,3vw,32px)',
            maxWidth: '780px',
          }}
        >
          <Link
            href={orderHref}
            style={{
              alignSelf: 'flex-start',
              font: '500 13.5px/1 var(--font-body)',
              overflowWrap: 'anywhere',
            }}
          >
            ← Order {one.order}
          </Link>
          <span style={{ ...label, padding: 0, color: 'var(--trust)', overflowWrap: 'anywhere' }}>
            Return · {one.order}
          </span>
          <h1 data-return-headline style={h1}>
            {head}
          </h1>
          <p style={lead}>{words}</p>
          {first?.state !== 'declined' && (
            <ol
              style={{
                margin: 0,
                padding: '24px 0 0',
                listStyle: 'none',
                display: 'grid',
                gridTemplateColumns: 'repeat(3,minmax(0,1fr))',
                borderTop: '1px solid var(--line)',
              }}
            >
              {steps.map((title, i) => {
                const done = i <= stage;
                return (
                  <li
                    key={title}
                    style={{
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '10px',
                      paddingRight: '12px',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center' }}>
                      <span
                        style={{
                          flex: 'none',
                          width: '14px',
                          height: '14px',
                          boxSizing: 'border-box',
                          borderRadius: '50%',
                          border: `1.5px solid ${done ? 'var(--trust)' : 'var(--line-strong)'}`,
                          background: done ? 'var(--trust)' : 'var(--bg)',
                        }}
                      />
                      <span
                        style={{
                          flex: 1,
                          height: '1.5px',
                          marginLeft: '6px',
                          background:
                            i < 2
                              ? i < stage
                                ? 'var(--trust)'
                                : 'var(--line-strong)'
                              : 'transparent',
                        }}
                      />
                    </div>
                    <span
                      style={{
                        font: '500 17px/1.25 var(--font-display)',
                        fontVariationSettings: 'var(--display-axes)',
                        color: done ? 'var(--text)' : 'var(--text-3)',
                      }}
                    >
                      {title}
                    </span>
                    <span style={{ font: '400 12px/1.4 var(--font-code)', color: 'var(--text-3)' }}>
                      {done ? date(dates[i] ?? null) : 'Next'}
                    </span>
                  </li>
                );
              })}
            </ol>
          )}
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: '56px minmax(0,1fr)',
              gap: '14px',
              alignItems: 'center',
              padding: '16px',
              background: 'var(--surface)',
              border: '1px solid var(--line)',
            }}
          >
            <div style={{ position: 'relative', aspectRatio: '4/5' }}>
              <Photo picture={line?.card?.picture ?? null} wanted={120} alt="" />
            </div>
            <span style={{ display: 'flex', flexDirection: 'column', gap: '4px', minWidth: 0 }}>
              <span
                style={{
                  font: '500 17px/1.2 var(--font-display)',
                  fontVariationSettings: 'var(--display-axes)',
                }}
              >
                {line?.card?.title ?? 'This piece'}
              </span>
              <span style={{ font: '400 13px/1.4 var(--font-body)', color: 'var(--text-3)' }}>
                Reason: {first === undefined ? '' : reasonOf(first.claim)}
              </span>
            </span>
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '14px 28px' }}>
            <Link
              href={orderHref}
              style={{
                paddingBottom: '4px',
                borderBottom: '1px solid currentColor',
                font: '500 14px/1 var(--font-body)',
              }}
            >
              Back to the order →
            </Link>
            <Link
              href="/"
              style={{
                paddingBottom: '4px',
                borderBottom: '1px solid currentColor',
                font: '500 14px/1 var(--font-body)',
              }}
            >
              Keep browsing →
            </Link>
          </div>
        </div>
      </div>
    );
  }

  if (!open) {
    return (
      <div style={page}>
        <div
          data-screen-label="Return request"
          style={{ display: 'flex', flexDirection: 'column', gap: '22px', maxWidth: '780px' }}
        >
          <Link
            href={orderHref}
            style={{
              alignSelf: 'flex-start',
              font: '500 13.5px/1 var(--font-body)',
              overflowWrap: 'anywhere',
            }}
          >
            ← Order {one.order}
          </Link>
          <h1 style={h1}>
            Returns have closed <i style={{ fontWeight: 400 }}>for this order.</i>
          </h1>
          <p style={lead}>
            {until === null
              ? 'This order hasn’t been delivered yet. Returns open for 7 days once it is.'
              : `Returns are open for 7 days after delivery, and this order’s window closed on ${date(until.toISOString())}.`}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div style={page}>
      <div
        data-screen-label="Return request"
        style={{
          display: 'flex',
          flexDirection: 'column',
          gap: 'clamp(22px,3vw,32px)',
          maxWidth: '780px',
        }}
      >
        <Link
          href={orderHref}
          style={{
            alignSelf: 'flex-start',
            font: '500 13.5px/1 var(--font-body)',
            overflowWrap: 'anywhere',
          }}
        >
          ← Order {one.order}
        </Link>
        <h1 style={h1}>Return a piece</h1>
        <p style={lead}>
          Returns are open for 7 days after delivery. This order’s window closes on{' '}
          {date(until.toISOString())}.
        </p>
        {problem !== null && (
          <div
            role="alert"
            style={{
              padding: '18px 20px',
              background: 'var(--danger-bg)',
              color: 'var(--danger)',
              font: '400 14.5px/1.5 var(--font-body)',
            }}
          >
            {problem}
          </div>
        )}
        <form
          onSubmit={(event) => void submit(event)}
          noValidate
          style={{ display: 'flex', flexDirection: 'column', gap: '28px' }}
        >
          <fieldset
            style={{
              margin: 0,
              padding: 0,
              border: 0,
              display: 'flex',
              flexDirection: 'column',
              gap: '12px',
            }}
          >
            <legend style={label}>Which piece?</legend>
            {one.lines.map((line) => {
              const on = chosen.has(line.piece);
              return (
                <label
                  key={line.piece}
                  style={{
                    display: 'grid',
                    gridTemplateColumns: '22px 56px minmax(0,1fr) auto',
                    gap: '14px',
                    alignItems: 'center',
                    padding: '14px 16px',
                    border: `1px solid ${on ? 'var(--text)' : 'var(--line)'}`,
                    background: 'var(--surface)',
                    cursor: 'pointer',
                  }}
                >
                  <input
                    type="checkbox"
                    checked={on}
                    onChange={() => {
                      const next = new Set(chosen);
                      if (on) next.delete(line.piece);
                      else next.add(line.piece);
                      setChosen(next);
                    }}
                    style={{ width: '20px', height: '20px', margin: 0, accentColor: 'var(--text)' }}
                  />
                  <div style={{ position: 'relative', aspectRatio: '4/5' }}>
                    <Photo picture={line.card?.picture ?? null} wanted={120} alt="" />
                  </div>
                  <span
                    style={{
                      font: '500 17px/1.2 var(--font-display)',
                      fontVariationSettings: 'var(--display-axes)',
                      minWidth: 0,
                      overflowWrap: 'anywhere',
                    }}
                  >
                    {line.card?.title ?? 'This piece'}
                  </span>
                  <span style={{ font: '500 14.5px/1 var(--font-body)', whiteSpace: 'nowrap' }}>
                    {rupeesOf(line.priceMinor)}
                  </span>
                </label>
              );
            })}
            {tried && chosen.size === 0 && (
              <span style={{ font: '400 13px/1.45 var(--font-body)', color: 'var(--danger)' }}>
                Choose the piece you’re sending back.
              </span>
            )}
          </fieldset>
          <fieldset
            style={{
              margin: 0,
              padding: 0,
              border: 0,
              display: 'flex',
              flexDirection: 'column',
              gap: '10px',
            }}
          >
            <legend style={label}>Why are you returning it?</legend>
            {REASONS.map(([code, title, words]) => (
              <label
                key={code}
                style={{
                  display: 'grid',
                  gridTemplateColumns: '22px minmax(0,1fr)',
                  gap: '14px',
                  alignItems: 'start',
                  padding: '14px 16px',
                  border: `1px solid ${claim === code ? 'var(--text)' : 'var(--line)'}`,
                  background: 'var(--surface)',
                  cursor: 'pointer',
                }}
              >
                <input
                  type="radio"
                  name="reason"
                  checked={claim === code}
                  onChange={() => {
                    setClaim(code);
                  }}
                  style={{
                    width: '18px',
                    height: '18px',
                    margin: '2px 0 0',
                    accentColor: 'var(--text)',
                  }}
                />
                <span style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                  <span style={{ font: '500 15px/1.35 var(--font-body)' }}>{title}</span>
                  <span
                    style={{
                      font: '400 13.5px/1.5 var(--font-body)',
                      color: 'var(--text-2)',
                      textWrap: 'pretty',
                    }}
                  >
                    {words}
                  </span>
                </span>
              </label>
            ))}
            {tried && claim === null && (
              <span style={{ font: '400 13px/1.45 var(--font-body)', color: 'var(--danger)' }}>
                Choose the reason that fits best.
              </span>
            )}
          </fieldset>
          {one.sampleNotes && (
            <div style={{ display: 'grid', gap: '8px' }}>
              <label htmlFor="return-note" style={label}>
                Anything we should know? (optional)
              </label>
              <textarea
                id="return-note"
                aria-describedby="note-help"
                rows={4}
                maxLength={500}
                style={{
                  padding: '14px',
                  font: '400 15px/1.5 var(--font-body)',
                  border: '1px solid var(--line-strong)',
                  resize: 'vertical',
                  minWidth: 0,
                }}
                value={note}
                disabled={busy}
                onChange={(event) => {
                  setNote(event.target.value);
                }}
              />
              <span
                id="note-help"
                style={{ font: '400 13px/1.5 var(--font-body)', color: 'var(--text-3)' }}
              >
                Test orders only. Leave out personal details. We discard this note when we decide
                the return.
              </span>
            </div>
          )}
          <button
            type="submit"
            disabled={busy}
            className="ink-button"
            style={{
              alignSelf: 'flex-start',
              minHeight: '56px',
              padding: '0 32px',
              border: 0,
              background: 'var(--text)',
              color: 'var(--bg)',
              font: '500 12px/1 var(--font-body)',
              letterSpacing: 'var(--track-label)',
              textTransform: 'uppercase',
              whiteSpace: 'nowrap',
              cursor: 'pointer',
            }}
          >
            Request a return
          </button>
        </form>
      </div>
    </div>
  );
}
