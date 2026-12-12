'use client';

import type { BuyerCard } from '@kalakar/contracts/buyer';
import Link from 'next/link';
import { badgeOf, makerLine, priceLine } from '../lib/card';
import { toggleKept, useShortlist } from '../lib/shortlist';
import { Photo } from './picture';

/** Piece Card.dc.html: a 4:5 well with its badge and heart, then craft, title, maker, price. */
export { badgeOf, makerLine, priceLine };

export function PieceCard({ p }: { p: BuyerCard }) {
  const kept = useShortlist();
  const on = kept.some(({ listing }) => listing === p.listing);
  const href = `/pieces/${p.slug}`;
  const sold = p.availability === 'sold';
  return (
    <article
      style={{
        position: 'relative',
        display: 'flex',
        flexDirection: 'column',
        gap: '14px',
        fontFamily: 'var(--font-body)',
        color: 'var(--text)',
      }}
    >
      <Link
        href={href}
        aria-label={p.title}
        style={{
          position: 'relative',
          display: 'block',
          aspectRatio: '4/5',
          overflow: 'hidden',
          background: 'var(--sunken)',
        }}
      >
        <Photo
          picture={p.picture}
          wanted={640}
          alt={p.title}
          caption={`photo · ${p.title.toLowerCase()}`}
          className="pc-zoom"
          style={{ opacity: sold ? 0.62 : 1, transition: 'transform 1.4s var(--ease-out)' }}
        />
        <span
          style={{
            position: 'absolute',
            left: '12px',
            top: '12px',
            padding: '6px 8px 5px',
            background: 'var(--surface)',
            font: '500 9.5px/1 var(--font-body)',
            letterSpacing: 'var(--track-label)',
            textTransform: 'uppercase',
            color: 'var(--text)',
            pointerEvents: 'none',
          }}
        >
          {badgeOf(p)}
        </span>
      </Link>
      <button
        type="button"
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          toggleKept(p);
        }}
        aria-label={on ? 'Remove from shortlist' : 'Add to shortlist'}
        aria-pressed={on}
        className="pc-press"
        style={{
          position: 'absolute',
          right: '10px',
          top: '10px',
          width: '38px',
          height: '38px',
          padding: '0',
          border: '0',
          borderRadius: '50%',
          background: 'var(--surface)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          font: '400 17px/1 system-ui,sans-serif',
          color: on ? 'var(--action)' : 'var(--text)',
          boxShadow: '0 1px 2px rgba(30,23,21,.14)',
          transition: 'transform var(--dur-fast) var(--ease-out)',
        }}
      >
        {on ? '♥\uFE0E' : '♡'}
      </button>
      <Link
        href={href}
        style={{ display: 'flex', flexDirection: 'column', gap: '6px', color: 'var(--text)' }}
      >
        <span
          style={{
            font: '500 10.5px/1 var(--font-body)',
            letterSpacing: 'var(--track-label)',
            textTransform: 'uppercase',
            color: 'var(--text-3)',
          }}
        >
          {p.craft?.name ?? ''}
        </span>
        <span
          style={{
            font: '500 19px/1.2 var(--font-display)',
            fontVariationSettings: 'var(--display-axes)',
            textWrap: 'pretty',
          }}
        >
          {p.title}
        </span>
        <span style={{ font: '400 13px/1.35 var(--font-body)', color: 'var(--text-3)' }}>
          {makerLine(p)}
        </span>
        <span style={{ font: '500 14px/1.35 var(--font-body)' }}>{priceLine(p)}</span>
      </Link>
    </article>
  );
}
