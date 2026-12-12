'use client';

import type { BuyerCard } from '@kalakar/contracts/buyer';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState, type TouchEvent } from 'react';
import { badgeOf, makerLine, priceLine } from '../lib/card';
import { Photo } from './picture';

const pad = (n: number) => String(n).padStart(2, '0');
const WORDS = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight'];
const ringButton = {
  width: '48px',
  height: '48px',
  border: '1px solid rgba(245,240,231,.3)',
  borderRadius: '50%',
  background: 'none',
  color: 'var(--on-night)',
  font: '400 18px/1 var(--font-body)',
} as const;

/** Home.dc.html's gallery walk (night band) and gallery mode, one piece at a time. */
export function GalleryWalk({ walk, month }: { walk: readonly BuyerCard[]; month: string }) {
  const [gm, setGm] = useState<number | null>(null);
  const rail = useRef<HTMLDivElement>(null);
  const figure = useRef<HTMLDivElement>(null);
  const touch = useRef(0);
  const n = walk.length;
  const step = useCallback(
    (d: number) => {
      setGm((s) => ((s ?? 0) + d + n) % n);
    },
    [n],
  );

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (gm === null) return;
      if (e.key === 'Escape') setGm(null);
      else if (e.key === 'ArrowRight') step(1);
      else if (e.key === 'ArrowLeft') step(-1);
    };
    window.addEventListener('keydown', key);
    return () => {
      window.removeEventListener('keydown', key);
    };
  }, [gm, step]);
  useEffect(() => {
    document.body.style.overflow = gm === null ? '' : 'hidden';
    if (gm !== null && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      figure.current?.animate(
        [
          { opacity: 0, transform: 'translateY(12px)' },
          { opacity: 1, transform: 'none' },
        ],
        { duration: 600, easing: 'cubic-bezier(.16,1,.3,1)' },
      );
    }
    return () => {
      document.body.style.overflow = '';
    };
  }, [gm]);

  const scrollRail = (d: number) => {
    const r = rail.current;
    if (r !== null) r.scrollBy({ left: d * r.clientWidth * 0.8, behavior: 'smooth' });
  };
  const g = gm === null ? undefined : walk[gm];

  return (
    <>
      <section
        data-screen-label="Gallery walk"
        style={{
          background: 'var(--night)',
          color: 'var(--on-night)',
          padding: 'clamp(64px,8vw,128px) 0 clamp(56px,7vw,104px)',
        }}
      >
        <div
          style={{
            maxWidth: 'var(--page-max)',
            margin: '0 auto',
            padding: '0 var(--gutter) clamp(32px,4vw,52px)',
            display: 'flex',
            flexWrap: 'wrap',
            gap: '24px',
            justifyContent: 'space-between',
            alignItems: 'flex-end',
          }}
        >
          <div
            data-reveal=""
            style={{ display: 'flex', flexDirection: 'column', gap: '16px', maxWidth: '640px' }}
          >
            <span
              style={{
                font: '400 11px/1 var(--font-code)',
                letterSpacing: '.14em',
                textTransform: 'uppercase',
                color: 'var(--on-night-2)',
              }}
            >
              The gallery walk · {month}
            </span>
            <h2
              style={{
                margin: '0',
                font: '500 clamp(36px,4.6vw,64px)/1 var(--font-display)',
                fontVariationSettings: 'var(--display-axes)',
                letterSpacing: '-.015em',
                textWrap: 'balance',
              }}
            >
              {n === 1 ? 'One piece.' : `${WORDS[n] ?? String(n)} pieces.`}{' '}
              <i style={{ fontWeight: '400' }}>Take your time.</i>
            </h2>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <button
              type="button"
              onClick={() => {
                scrollRail(-1);
              }}
              aria-label="Previous pieces"
              style={ringButton}
              className="ring-hover"
            >
              ←
            </button>
            <button
              type="button"
              onClick={() => {
                scrollRail(1);
              }}
              aria-label="Next pieces"
              style={ringButton}
              className="ring-hover"
            >
              →
            </button>
            <button
              type="button"
              onClick={() => {
                setGm(0);
              }}
              style={{
                whiteSpace: 'nowrap',
                marginLeft: '10px',
                minHeight: '48px',
                padding: '0 20px',
                border: '1px solid var(--on-night)',
                background: 'none',
                color: 'var(--on-night)',
                font: '500 11.5px/1 var(--font-body)',
                letterSpacing: 'var(--track-label)',
                textTransform: 'uppercase',
              }}
              className="invert-hover"
            >
              Gallery mode
            </button>
          </div>
        </div>
        <div
          ref={rail}
          className="rail"
          style={{
            display: 'flex',
            gap: 'clamp(20px,3vw,44px)',
            overflowX: 'auto',
            scrollSnapType: 'x mandatory',
            scrollPadding: '0 var(--gutter)',
            padding: '0 var(--gutter) 8px',
            scrollbarWidth: 'none',
          }}
        >
          {walk.map((w, i) => (
            <figure
              key={w.listing}
              style={{
                flex: 'none',
                width: 'clamp(258px,31vw,440px)',
                margin: '0',
                scrollSnapAlign: 'start',
                display: 'flex',
                flexDirection: 'column',
                gap: '18px',
              }}
            >
              <button
                type="button"
                onClick={() => {
                  setGm(i);
                }}
                aria-label={`Open ${w.title} in gallery mode`}
                style={{
                  position: 'relative',
                  display: 'block',
                  width: '100%',
                  aspectRatio: '4/5',
                  padding: '0',
                  border: '0',
                  overflow: 'hidden',
                  background: 'var(--sunken)',
                  cursor: 'zoom-in',
                }}
              >
                <Photo
                  picture={w.picture}
                  wanted={880}
                  alt={w.title}
                  caption={`photo · ${w.title.toLowerCase()}`}
                />
                <span
                  style={{
                    position: 'absolute',
                    left: '14px',
                    top: '14px',
                    padding: '6px 8px 5px',
                    background: 'var(--surface)',
                    font: '500 9.5px/1 var(--font-body)',
                    letterSpacing: 'var(--track-label)',
                    textTransform: 'uppercase',
                    color: 'var(--text)',
                  }}
                >
                  {badgeOf(w)}
                </span>
              </button>
              <figcaption style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    gap: '12px',
                    font: '400 11px/1 var(--font-code)',
                    letterSpacing: '.06em',
                    color: 'var(--on-night-2)',
                  }}
                >
                  <span>No. {pad(i + 1)}</span>
                  <span>{w.craft?.name ?? ''}</span>
                </div>
                <Link
                  href={`/pieces/${w.slug}`}
                  style={{
                    font: '500 24px/1.15 var(--font-display)',
                    fontVariationSettings: 'var(--display-axes)',
                    color: 'var(--on-night)',
                    textWrap: 'pretty',
                  }}
                >
                  {w.title}
                </Link>
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    gap: '12px',
                    font: '400 13.5px/1.4 var(--font-body)',
                    color: 'var(--on-night-2)',
                  }}
                >
                  <span>{makerLine(w)}</span>
                  <span
                    style={{ color: 'var(--on-night)', fontWeight: '500', whiteSpace: 'nowrap' }}
                  >
                    {priceLine(w)}
                  </span>
                </div>
              </figcaption>
            </figure>
          ))}
          <Link
            href="/search"
            style={{
              flex: 'none',
              width: 'clamp(200px,20vw,280px)',
              aspectRatio: '4/5',
              scrollSnapAlign: 'start',
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'flex-end',
              gap: '10px',
              padding: '24px',
              boxSizing: 'border-box',
              border: '1px solid rgba(245,240,231,.22)',
              color: 'var(--on-night)',
            }}
            className="ring-hover"
          >
            <span
              style={{
                font: '500 26px/1.1 var(--font-display)',
                fontVariationSettings: 'var(--display-axes)',
              }}
            >
              See every piece
            </span>
            <span style={{ font: '400 13px/1.4 var(--font-body)', color: 'var(--on-night-2)' }}>
              Quiet grids, newest first →
            </span>
          </Link>
        </div>
      </section>
      {g !== undefined && gm !== null && (
        <div
          role="dialog"
          aria-label="Gallery mode"
          onTouchStart={(e: TouchEvent) => {
            touch.current = e.touches[0]?.clientX ?? 0;
          }}
          onTouchEnd={(e: TouchEvent) => {
            const dx = (e.changedTouches[0]?.clientX ?? 0) - touch.current;
            if (Math.abs(dx) > 50) step(dx < 0 ? 1 : -1);
          }}
          style={{
            position: 'fixed',
            inset: '0',
            zIndex: 200,
            background: 'var(--night)',
            color: 'var(--on-night)',
            display: 'flex',
            flexDirection: 'column',
          }}
        >
          <div
            style={{
              flex: 'none',
              height: '64px',
              padding: '0 var(--gutter)',
              display: 'grid',
              gridTemplateColumns: '1fr auto 1fr',
              alignItems: 'center',
              borderBottom: '1px solid rgba(245,240,231,.12)',
            }}
          >
            <span
              style={{
                font: '400 11px/1 var(--font-code)',
                letterSpacing: '.14em',
                textTransform: 'uppercase',
                color: 'var(--on-night-2)',
              }}
            >
              Gallery mode
            </span>
            <span style={{ font: '400 13px/1 var(--font-code)', letterSpacing: '.08em' }}>
              {pad(gm + 1)} / {pad(n)}
            </span>
            <button
              type="button"
              onClick={() => {
                setGm(null);
              }}
              style={{
                justifySelf: 'end',
                minHeight: '44px',
                padding: '0',
                border: '0',
                background: 'none',
                color: 'var(--on-night)',
                font: '500 11.5px/1 var(--font-body)',
                letterSpacing: 'var(--track-label)',
                textTransform: 'uppercase',
              }}
            >
              Close · Esc
            </button>
          </div>
          <div
            style={{
              flex: '1',
              minHeight: '0',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 'clamp(8px,3vw,40px)',
              padding: 'clamp(16px,3vw,40px) var(--gutter)',
            }}
          >
            <button
              type="button"
              onClick={() => {
                step(-1);
              }}
              aria-label="Previous piece"
              style={{ ...ringButton, flex: 'none', width: '52px', height: '52px' }}
              className="ring-hover"
            >
              ←
            </button>
            <div
              ref={figure}
              style={{
                flex: '0 1 auto',
                minWidth: '0',
                display: 'flex',
                flexWrap: 'wrap',
                alignItems: 'flex-end',
                justifyContent: 'center',
                gap: 'clamp(20px,3vw,48px)',
              }}
            >
              <Link
                href={`/pieces/${g.slug}`}
                aria-label={g.title}
                style={{
                  position: 'relative',
                  display: 'block',
                  width: 'min(72vw,calc(64vh * .8),560px)',
                  aspectRatio: '4/5',
                  overflow: 'hidden',
                }}
              >
                <Photo
                  picture={g.picture}
                  wanted={1120}
                  alt={g.title}
                  caption={`photo · ${g.title.toLowerCase()}`}
                />
              </Link>
              <div
                style={{
                  flex: '0 1 300px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '12px',
                  paddingBottom: '4px',
                }}
              >
                <span
                  style={{
                    font: '400 11px/1 var(--font-code)',
                    letterSpacing: '.08em',
                    color: 'var(--on-night-2)',
                  }}
                >
                  No. {pad(gm + 1)} · {g.craft?.name ?? ''}
                </span>
                <span
                  style={{
                    font: '500 clamp(26px,2.6vw,36px)/1.1 var(--font-display)',
                    fontVariationSettings: 'var(--display-axes)',
                    textWrap: 'balance',
                  }}
                >
                  {g.title}
                </span>
                <span style={{ font: '400 14px/1.4 var(--font-body)', color: 'var(--on-night-2)' }}>
                  {makerLine(g)}
                </span>
                <span style={{ font: '500 17px/1 var(--font-body)' }}>{priceLine(g)}</span>
                <Link
                  href={`/pieces/${g.slug}`}
                  style={{
                    alignSelf: 'flex-start',
                    marginTop: '8px',
                    paddingBottom: '4px',
                    borderBottom: '1px solid var(--peacock-300)',
                    font: '500 14px/1 var(--font-body)',
                    color: 'var(--peacock-300)',
                  }}
                >
                  Follow its thread →
                </Link>
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                step(1);
              }}
              aria-label="Next piece"
              style={{ ...ringButton, flex: 'none', width: '52px', height: '52px' }}
              className="ring-hover"
            >
              →
            </button>
          </div>
          <div style={{ flex: 'none', height: '2px', background: 'rgba(245,240,231,.12)' }}>
            <div
              style={{
                height: '100%',
                width: `${String(((gm + 1) / n) * 100)}%`,
                background: 'var(--lac-300)',
                transition: 'width var(--dur-slow) var(--ease-thread)',
              }}
            />
          </div>
        </div>
      )}
    </>
  );
}

/** The hero's "Begin the gallery walk": scrolls to the walk and opens gallery mode there. */
export function BeginWalk() {
  return (
    <button
      type="button"
      onClick={() => {
        document
          .querySelector('[data-screen-label="Gallery walk"] [aria-label^="Open "]')
          ?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      }}
      style={{
        whiteSpace: 'nowrap',
        minHeight: '52px',
        padding: '0 26px',
        border: '0',
        background: 'var(--text)',
        color: 'var(--bg)',
        font: '500 12px/1 var(--font-body)',
        letterSpacing: 'var(--track-label)',
        textTransform: 'uppercase',
        transition: 'background var(--dur-base) var(--ease-out)',
      }}
      className="ink-button"
    >
      Begin the gallery walk
    </button>
  );
}
