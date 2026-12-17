'use client';

import Link from 'next/link';
import { useEffect, useState, type CSSProperties } from 'react';
import { BAG_CHANGED, mergeGuestBag, readBag } from '../lib/shop';
import { useBuyer } from './buyer-session';

/**
 * The header's way to the bag, with how many pieces are in it. When a buyer signs in, this
 * browser's guest bag joins theirs, once (D-20; decision 0096).
 */
export function BagLink({
  style,
  onClick,
  badge,
}: {
  readonly style: CSSProperties;
  readonly onClick?: () => void;
  /** The desktop header's dark pill; the mobile menu says `Bag · n`. */
  readonly badge: boolean;
}) {
  const { state } = useBuyer();
  const [count, setCount] = useState(0);
  useEffect(() => {
    if (state.kind === 'unknown') return;
    let live = true;
    const signedIn = state.kind === 'signed-in';
    const count = () =>
      void readBag(signedIn)
        .then((bag) => {
          if (live) setCount(bag.lines.length);
        })
        .catch(() => undefined);
    // A failed merge leaves the guest bag here, to be tried at the next page.
    void (signedIn ? mergeGuestBag().catch(() => undefined) : Promise.resolve()).then(count);
    addEventListener(BAG_CHANGED, count);
    return () => {
      live = false;
      removeEventListener(BAG_CHANGED, count);
    };
  }, [state.kind]);
  return (
    <Link
      href="/bag"
      {...(onClick === undefined ? {} : { onClick })}
      data-bag-count={count}
      style={{ display: 'flex', alignItems: 'center', gap: '7px', ...style }}
    >
      {badge ? 'Bag' : `Bag · ${String(count)}`}
      {badge && count > 0 && (
        <span
          style={{
            minWidth: '18px',
            height: '18px',
            padding: '0 5px',
            boxSizing: 'border-box',
            borderRadius: 'var(--radius-pill)',
            background: 'var(--action)',
            color: 'var(--on-action)',
            font: '500 10.5px/18px var(--font-body)',
            letterSpacing: '0',
            textAlign: 'center',
          }}
        >
          {count}
        </span>
      )}
    </Link>
  );
}
