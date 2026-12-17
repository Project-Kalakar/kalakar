'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { BAG_CHANGED, addToBag, readBag, wordsOf } from '../lib/shop';
import { useBuyer } from './buyer-session';

const HOLD_MS = 15 * 60_000;

/**
 * Product.dc.html's buy area (README §8, 02): "Add to bag" for a free piece, the hold's countdown
 * once it is in this buyer's bag, and the reserved panel when someone else holds it. A piece in
 * one's own bag is reserved to everyone else, so only the browser can tell the two apart.
 */
export function BuyArea({
  listing,
  reservedNow,
  shortlist,
  reservedPanel,
}: {
  readonly listing: string;
  /** What the public page says: held by some bag, perhaps this one. */
  readonly reservedNow: boolean;
  readonly shortlist: ReactNode;
  readonly reservedPanel: ReactNode;
}) {
  const { state } = useBuyer();
  const [until, setUntil] = useState<string | null>(null);
  const [checked, setChecked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());

  const load = useCallback(async () => {
    if (state.kind === 'unknown') return;
    try {
      const bag = await readBag(state.kind === 'signed-in');
      setUntil(bag.lines.find((line) => line.listing === listing)?.heldUntil ?? null);
    } catch {
      setUntil(null);
    }
    setChecked(true);
  }, [listing, state.kind]);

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
    if (until === null) return;
    const timer = setInterval(() => {
      setNow(Date.now());
    }, 1000);
    return () => {
      clearInterval(timer);
    };
  }, [until]);

  const left = until === null ? 0 : Math.max(0, new Date(until).getTime() - now);
  if (left > 0) {
    return (
      <div
        data-buy="in-bag"
        style={{
          display: 'flex',
          flexDirection: 'column',
          gap: '12px',
          padding: '18px',
          background: 'var(--surface)',
          border: '1px solid var(--line)',
        }}
      >
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'baseline',
            gap: '12px',
          }}
        >
          <span style={{ font: '500 15px/1.3 var(--font-body)' }}>In your bag, held for you</span>
          <span style={{ font: '400 15px/1 var(--font-code)' }}>
            {`${String(Math.floor(left / 60_000))}:${String(Math.floor(left / 1000) % 60).padStart(2, '0')}`}
          </span>
        </div>
        <div style={{ height: '1.5px', background: 'var(--line)' }}>
          <div
            style={{
              height: '100%',
              width: `${((left / HOLD_MS) * 100).toFixed(2)}%`,
              background: 'var(--action)',
              transition: 'width 1s linear',
            }}
          />
        </div>
        <span
          style={{
            font: '400 13px/1.55 var(--font-body)',
            color: 'var(--text-3)',
            textWrap: 'pretty',
          }}
        >
          No rush. We hold each piece for 15 minutes while you browse. After that it quietly returns
          to the gallery.
        </span>
        <Link
          href="/bag"
          className="action-button"
          style={{
            minHeight: '52px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            background: 'var(--action)',
            color: 'var(--on-action)',
            font: '500 12px/1 var(--font-body)',
            letterSpacing: 'var(--track-label)',
            textTransform: 'uppercase',
          }}
        >
          View bag
        </Link>
      </div>
    );
  }
  // Until the bag has answered, a reserved piece may be this buyer's own: show nothing yet.
  if (reservedNow) return checked ? <>{reservedPanel}</> : null;
  return (
    <div data-buy="free" style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
      <div style={{ display: 'flex', gap: '10px' }}>
        <button
          type="button"
          disabled={busy || state.kind === 'unknown'}
          onClick={() => {
            setBusy(true);
            void addToBag(listing, state.kind === 'signed-in')
              .then(() => {
                setProblem(null);
              })
              .catch((error: unknown) => {
                setProblem(wordsOf(error));
              })
              .finally(() => {
                setBusy(false);
              });
          }}
          className="action-button"
          style={{
            flex: '1',
            minHeight: '56px',
            border: '0',
            background: 'var(--action)',
            color: 'var(--on-action)',
            font: '500 12px/1 var(--font-body)',
            letterSpacing: 'var(--track-label)',
            textTransform: 'uppercase',
            whiteSpace: 'nowrap',
            cursor: 'pointer',
            transition: 'background var(--dur-base) var(--ease-out)',
          }}
        >
          Add to bag
        </button>
        {shortlist}
      </div>
      {problem !== null && (
        <span
          role="alert"
          style={{ font: '400 13.5px/1.5 var(--font-body)', color: 'var(--danger)' }}
        >
          {problem}
        </span>
      )}
      <span style={{ font: '400 13px/1.5 var(--font-body)', color: 'var(--text-3)' }}>
        One of one. There is no second piece like it, and there won’t be.
      </span>
    </div>
  );
}
