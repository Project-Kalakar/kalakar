'use client';

import type { BuyerCard, BuyerPicture } from '@kalakar/contracts/buyer';
import { useCallback, useEffect, useRef, useState, type TouchEvent } from 'react';
import { toggleKept, useShortlist } from '../lib/shortlist';
import { Photo } from './picture';

export interface ViewerPhoto {
  readonly picture: BuyerPicture;
  readonly label: string;
  readonly wip: boolean;
}

const ring = {
  flex: 'none',
  width: '52px',
  height: '52px',
  border: '1px solid rgba(245,240,231,.3)',
  borderRadius: '50%',
  background: 'none',
  color: 'var(--on-night)',
  font: '400 18px/1 var(--font-body)',
} as const;

/** Opens the photo viewer at a photo, from anywhere on the page (the timeline's chips). */
export function openPhoto(index: number): void {
  window.dispatchEvent(new CustomEvent('kalakar:photo', { detail: index }));
}

/**
 * Product.dc.html's photos: the 4:5 main image with its badge and "Gallery mode", 72 px thumbnails,
 * and the full-screen viewer (counter, arrows, swipe, Esc, a thumbnail strip, "Work in progress").
 */
export function ProductPhotos({
  title,
  badge,
  sold,
  photos,
}: {
  title: string;
  badge: string;
  sold: boolean;
  photos: readonly ViewerPhoto[];
}) {
  const finished = photos.filter(({ wip }) => !wip);
  const [img, setImg] = useState(0);
  const [lb, setLb] = useState<number | null>(null);
  const figure = useRef<HTMLDivElement>(null);
  const touch = useRef(0);
  const n = photos.length;
  const step = useCallback(
    (d: number) => {
      if (n > 0) setLb((s) => ((s ?? 0) + d + n) % n);
    },
    [n],
  );
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (lb === null) return;
      if (e.key === 'Escape') setLb(null);
      else if (e.key === 'ArrowRight') step(1);
      else if (e.key === 'ArrowLeft') step(-1);
    };
    const open = (e: Event) => {
      setLb((e as CustomEvent<number>).detail);
    };
    window.addEventListener('keydown', key);
    window.addEventListener('kalakar:photo', open);
    return () => {
      window.removeEventListener('keydown', key);
      window.removeEventListener('kalakar:photo', open);
    };
  }, [lb, step]);
  useEffect(() => {
    document.body.style.overflow = lb === null ? '' : 'hidden';
    if (lb !== null && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      figure.current?.animate(
        [
          { opacity: 0, transform: 'scale(.985)' },
          { opacity: 1, transform: 'none' },
        ],
        {
          duration: 480,
          easing: 'cubic-bezier(.16,1,.3,1)',
        },
      );
    }
    return () => {
      document.body.style.overflow = '';
    };
  }, [lb]);

  const main = finished[Math.min(img, finished.length - 1)];
  const shown = lb === null ? undefined : photos[lb];
  const pad = (k: number) => String(k).padStart(2, '0');
  return (
    <div
      style={{
        flex: '1.25 1 500px',
        minWidth: '0',
        display: 'flex',
        flexDirection: 'column',
        gap: '12px',
      }}
    >
      <button
        type="button"
        onClick={() => {
          if (n > 0) setLb(Math.min(img, Math.max(finished.length - 1, 0)));
        }}
        aria-label="Open photos in gallery mode"
        style={{
          position: 'relative',
          display: 'block',
          width: '100%',
          aspectRatio: '4/5',
          padding: '0',
          border: '0',
          overflow: 'hidden',
          background: 'var(--sunken)',
          opacity: sold ? 0.7 : 1,
          cursor: 'zoom-in',
        }}
      >
        <Photo
          picture={main?.picture ?? null}
          wanted={1200}
          alt={title}
          caption={`photo · ${title.toLowerCase()}`}
        />
        <span
          style={{
            position: 'absolute',
            right: '12px',
            top: '12px',
            padding: '8px 10px',
            background: 'var(--surface)',
            font: '500 10px/1 var(--font-body)',
            letterSpacing: 'var(--track-label)',
            textTransform: 'uppercase',
            color: 'var(--text)',
          }}
        >
          Gallery mode
        </span>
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
          }}
        >
          {badge}
        </span>
      </button>
      {finished.length > 1 && (
        <div
          style={{
            display: 'flex',
            gap: '10px',
            overflowX: 'auto',
            scrollbarWidth: 'none',
            padding: '3px',
          }}
        >
          {finished.map((f, i) => (
            <button
              key={f.picture.asset}
              type="button"
              onClick={() => {
                setImg(i);
              }}
              aria-label={`Photo: ${f.label}`}
              style={{
                position: 'relative',
                flex: 'none',
                width: '72px',
                aspectRatio: '4/5',
                padding: '0',
                border: '0',
                overflow: 'hidden',
                outline: `1.5px solid ${i === img ? 'var(--text)' : 'transparent'}`,
                outlineOffset: '2px',
              }}
            >
              <Photo picture={f.picture} wanted={160} alt="" />
            </button>
          ))}
        </div>
      )}
      {shown !== undefined && lb !== null && (
        <div
          role="dialog"
          aria-label="Photos"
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
            display: 'flex',
            flexDirection: 'column',
            background: 'var(--night)',
            color: 'var(--on-night)',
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
                overflow: 'hidden',
                whiteSpace: 'nowrap',
                textOverflow: 'ellipsis',
                font: '500 17px/1 var(--font-display)',
                fontVariationSettings: 'var(--display-axes)',
              }}
            >
              {title}
            </span>
            <span
              style={{
                padding: '0 16px',
                font: '400 13px/1 var(--font-code)',
                letterSpacing: '.08em',
              }}
            >
              {pad(lb + 1)} / {pad(n)}
            </span>
            <button
              type="button"
              onClick={() => {
                setLb(null);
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
              padding: 'clamp(16px,3vw,36px) var(--gutter)',
            }}
          >
            <button
              type="button"
              onClick={() => {
                step(-1);
              }}
              aria-label="Previous photo"
              style={ring}
            >
              ←
            </button>
            <div
              ref={figure}
              style={{
                position: 'relative',
                width: 'min(76vw,calc(68vh * .8),620px)',
                aspectRatio: '4/5',
                overflow: 'hidden',
              }}
            >
              <Photo picture={shown.picture} wanted={1240} alt={shown.label} />
              {shown.wip && (
                <span
                  style={{
                    position: 'absolute',
                    right: '12px',
                    bottom: '11px',
                    font: '500 11px/1 var(--font-body)',
                    letterSpacing: '.04em',
                    color: '#F5F0E7',
                  }}
                >
                  Work in progress
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={() => {
                step(1);
              }}
              aria-label="Next photo"
              style={ring}
            >
              →
            </button>
          </div>
          <div
            style={{
              flex: 'none',
              display: 'flex',
              justifyContent: 'center',
              gap: '8px',
              padding: '0 var(--gutter) 22px',
              overflowX: 'auto',
            }}
          >
            {photos.map((t, i) => (
              <button
                key={t.picture.asset}
                type="button"
                onClick={() => {
                  setLb(i);
                }}
                aria-label={t.label}
                style={{
                  position: 'relative',
                  flex: 'none',
                  width: '44px',
                  aspectRatio: '4/5',
                  padding: '0',
                  border: '0',
                  overflow: 'hidden',
                  outline: `1.5px solid ${i === lb ? 'var(--on-night)' : 'transparent'}`,
                  outlineOffset: '2px',
                }}
              >
                <Photo picture={t.picture} wanted={100} alt="" />
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

/** The product's 56 px heart (README §5): shortlist, kept on this device. */
export function ShortlistSquare({ card }: { card: BuyerCard }) {
  const kept = useShortlist();
  const on = kept.some(({ listing }) => listing === card.listing);
  return (
    <button
      type="button"
      onClick={() => {
        toggleKept(card);
      }}
      aria-label={on ? 'Remove from shortlist' : 'Add to shortlist'}
      aria-pressed={on}
      className="pc-press"
      style={{
        flex: 'none',
        width: '56px',
        minHeight: '56px',
        border: '1px solid var(--text)',
        background: 'none',
        font: '400 20px/1 system-ui,sans-serif',
        color: on ? 'var(--action)' : 'var(--text)',
      }}
    >
      {on ? '♥︎' : '♡'}
    </button>
  );
}

/** The reserved state's shortlist button. */
export function ShortlistWide({ card }: { card: BuyerCard }) {
  const kept = useShortlist();
  const on = kept.some(({ listing }) => listing === card.listing);
  return (
    <button
      type="button"
      onClick={() => {
        toggleKept(card);
      }}
      style={{
        minHeight: '52px',
        border: '1px solid var(--text)',
        background: 'none',
        font: '500 12px/1 var(--font-body)',
        letterSpacing: 'var(--track-label)',
        textTransform: 'uppercase',
      }}
    >
      {on ? '♥︎ On your shortlist' : '♡ Shortlist it'}
    </button>
  );
}

/** A work-in-progress photo on the timeline: opens the viewer there. */
export function WipChip({ picture, index }: { picture: BuyerPicture; index: number }) {
  return (
    <button
      type="button"
      onClick={() => {
        openPhoto(index);
      }}
      aria-label="Work in progress photo"
      style={{
        position: 'relative',
        width: 'clamp(128px,14vw,176px)',
        aspectRatio: '4/3',
        padding: '0',
        border: '0',
        overflow: 'hidden',
        background: 'linear-gradient(160deg,#B9A88F,#8C7A62)',
        cursor: 'zoom-in',
      }}
    >
      <Photo
        picture={picture}
        wanted={360}
        alt=""
        ground="linear-gradient(160deg,#B9A88F,#8C7A62)"
      />
      <span
        style={{
          position: 'absolute',
          right: '6px',
          bottom: '6px',
          font: '500 9px/1 var(--font-body)',
          letterSpacing: '.04em',
          color: '#F5F0E7',
        }}
      >
        Work in progress
      </span>
    </button>
  );
}
