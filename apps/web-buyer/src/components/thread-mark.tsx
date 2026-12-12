import type { CSSProperties } from 'react';

/** The Red Thread mark alone (brand/logo/kalakar-mark-*.svg), drawn once on arrival (README §3). */
export function ThreadMark({
  style,
  animate = false,
}: {
  style?: CSSProperties;
  animate?: boolean;
}) {
  return (
    <svg viewBox="0 0 120 120" aria-hidden="true" style={{ display: 'block', ...style }}>
      <g transform="translate(-10.5 2.5)">
        <path
          d="M42 18L42 100C42 82 50 62 66 58C80 55 84 68 72 73C64 76 54 73 52 71C62 77 72 98 88 100C96 101 102 98 106 94"
          fill="none"
          stroke="currentColor"
          strokeWidth="6.5"
          strokeLinecap="round"
          strokeLinejoin="round"
          pathLength={1}
          className={animate ? 'thread-draw' : undefined}
        />
      </g>
    </svg>
  );
}
