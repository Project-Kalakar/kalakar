'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { ThreadMark } from './thread-mark';

/** Info.dc.html?page=404. */
export function NotFoundView() {
  const router = useRouter();
  const [q, setQ] = useState('');
  return (
    <section
      data-screen-label="Page not found"
      style={{
        maxWidth: 'var(--page-max)',
        margin: '0 auto',
        padding: 'clamp(56px,9vw,150px) var(--gutter) clamp(80px,10vw,144px)',
        display: 'flex',
        flexWrap: 'wrap',
        gap: 'clamp(32px,6vw,96px)',
        alignItems: 'center',
      }}
    >
      <div
        style={{
          flex: '1.3 1 460px',
          minWidth: '0',
          display: 'flex',
          flexDirection: 'column',
          gap: '22px',
        }}
      >
        <span
          style={{
            font: '400 12px/1 var(--font-code)',
            letterSpacing: '.12em',
            textTransform: 'uppercase',
            color: 'var(--text-3)',
          }}
        >
          404 · Page not found
        </span>
        <h1
          style={{
            margin: '0',
            font: '500 clamp(48px,6.6vw,104px)/.96 var(--font-display)',
            fontVariationSettings: 'var(--display-axes)',
            letterSpacing: '-.025em',
            textWrap: 'balance',
          }}
        >
          This thread <i style={{ fontWeight: '400' }}>leads nowhere.</i>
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
          The page you were after has moved, or never existed. Sold pieces keep their pages, so if
          you followed a link to a piece, the code on its tag will still find it.
        </p>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            router.push(`/search?q=${encodeURIComponent(q.trim())}`);
          }}
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '14px',
            maxWidth: '560px',
            borderBottom: '1.5px solid var(--text)',
          }}
        >
          <input
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
            }}
            placeholder="Search pieces, crafts, makers"
            aria-label="Search"
            style={{
              flex: '1',
              minWidth: '0',
              border: '0',
              background: 'none',
              outline: 'none',
              padding: '10px 0 12px',
              font: '400 22px/1.2 var(--font-display)',
              fontVariationSettings: 'var(--display-axes)',
              color: 'var(--text)',
            }}
          />
          <button
            type="submit"
            style={{
              flex: 'none',
              padding: '10px 0',
              border: '0',
              background: 'none',
              font: '500 12px/1 var(--font-body)',
              letterSpacing: 'var(--track-label)',
              textTransform: 'uppercase',
              whiteSpace: 'nowrap',
            }}
          >
            Search →
          </button>
        </form>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', paddingTop: '6px' }}>
          {[
            { label: 'Home', href: '/' },
            { label: 'Craft atlas', href: '/crafts' },
            { label: 'Verify a tag', href: '/verify' },
          ].map((l) => (
            <Link
              key={l.href}
              href={l.href}
              style={{
                padding: '10px 14px',
                border: '1px solid var(--line-strong)',
                borderRadius: 'var(--radius-pill)',
                font: '400 14px/1 var(--font-body)',
                color: 'var(--text)',
                whiteSpace: 'nowrap',
              }}
              className="chip-hover"
            >
              {l.label}
            </Link>
          ))}
        </div>
      </div>
      <div
        style={{
          flex: '1 1 280px',
          display: 'flex',
          justifyContent: 'center',
          color: 'var(--brand)',
        }}
      >
        <ThreadMark
          animate
          style={{ width: 'clamp(180px,22vw,300px)', height: 'clamp(180px,22vw,300px)' }}
        />
      </div>
    </section>
  );
}
