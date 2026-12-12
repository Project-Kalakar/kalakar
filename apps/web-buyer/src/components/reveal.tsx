'use client';

import { useEffect, useRef, type CSSProperties, type ReactNode } from 'react';

/**
 * The design's reveal on scroll (README §4, kalakar-data.js `reveal`): elements marked
 * `data-reveal` fade and rise into view, 900 ms, staggered 110 ms by `data-delay`; a
 * `data-reveal="line"` draws downwards over 2200 ms. Already in view on load: not animated. Reduced
 * motion: nothing moves.
 */
export function Reveal({ children, style }: { children: ReactNode; style?: CSSProperties }) {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = root.current;
    if (element === null || !('IntersectionObserver' in window)) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const vh = window.innerHeight;
    const io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const el = entry.target as HTMLElement;
          const line = el.dataset['reveal'] === 'line';
          io.unobserve(el);
          el.style.opacity = '';
          el.animate(
            line
              ? [{ transform: 'scaleY(0)' }, { transform: 'scaleY(1)' }]
              : [
                  { opacity: 0, transform: 'translateY(22px)' },
                  { opacity: 1, transform: 'none' },
                ],
            {
              duration: line ? 2200 : 900,
              delay: Number(el.dataset['delay'] ?? 0) * 110,
              easing: 'cubic-bezier(.16,1,.3,1)',
              fill: 'backwards',
            },
          );
        }
      },
      { rootMargin: '0px 0px -6% 0px' },
    );
    for (const el of element.querySelectorAll<HTMLElement>('[data-reveal]')) {
      if (el.dataset['seen'] !== undefined) continue;
      el.dataset['seen'] = '1';
      if (el.getBoundingClientRect().top < vh * 0.94) continue;
      if (el.dataset['reveal'] !== 'line') el.style.opacity = '0';
      io.observe(el);
    }
    return () => {
      io.disconnect();
    };
  }, []);
  return (
    <div ref={root} style={style}>
      {children}
    </div>
  );
}
