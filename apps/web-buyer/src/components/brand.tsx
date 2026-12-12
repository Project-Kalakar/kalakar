import type { CSSProperties } from 'react';

/**
 * The Red Thread lockup (brand/logo/kalakar-logo-*.svg), inlined so the page's fonts set its text
 * (README §3). The ink is `currentColor`: lac on light grounds, ivory on dark.
 */
export function Logo({ style, title = 'Kalakar' }: { style?: CSSProperties; title?: string }) {
  return (
    <svg viewBox="0 0 420 120" role="img" aria-label={title} style={{ display: 'block', ...style }}>
      <g transform="translate(-9.7 10) scale(.9)">
        <path
          d="M33 22C35 17 39 15 42 18L42 100C42 82 50 62 66 58C80 55 84 68 72 73C64 76 54 73 52 71C62 77 72 98 88 100"
          fill="none"
          stroke="currentColor"
          strokeWidth="6.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </g>
      <path
        d="M69.5 100C80 101.3 128 113 210 112C290 111 352 106 400 93"
        fill="none"
        stroke="currentColor"
        strokeWidth="5.85"
        strokeLinecap="round"
      />
      <text
        x="74"
        y="100"
        fill="currentColor"
        fontSize="100"
        letterSpacing="-1"
        style={{ fontFamily: 'var(--font-logo), serif' }}
      >
        alakar
      </text>
    </svg>
  );
}

const SEAL_EDGE =
  'M111.69 60.00C111.92 62.63 111.12 65.41 110.48 67.99C109.83 70.58 108.90 73.14 107.80 75.53C106.70 77.92 105.31 80.20 103.85 82.34C102.40 84.49 100.53 86.27 99.07 88.39C97.61 90.51 96.64 93.00 95.07 95.07C93.50 97.14 91.81 99.42 89.65 100.81C87.49 102.20 84.60 102.65 82.12 103.42C79.64 104.20 77.21 104.81 74.77 105.46C72.33 106.10 69.95 107.01 67.49 107.30C65.03 107.60 62.48 107.31 60.00 107.23C57.52 107.15 55.05 107.08 52.59 106.80C50.12 106.53 47.58 106.27 45.19 105.57C42.81 104.88 40.70 103.50 38.28 102.62C35.87 101.74 33.30 101.21 30.71 100.31C28.12 99.41 24.94 98.83 22.76 97.24C20.58 95.65 18.94 93.16 17.63 90.78C16.33 88.40 15.65 85.57 14.92 82.97C14.18 80.37 13.51 77.79 13.21 75.20C12.90 72.61 13.18 69.96 13.09 67.43C13.00 64.90 12.80 62.50 12.66 60.00C12.51 57.50 11.88 54.88 12.22 52.43C12.56 49.98 13.76 47.60 14.71 45.28C15.66 42.97 16.96 40.89 17.92 38.56C18.88 36.22 19.28 33.53 20.47 31.28C21.66 29.03 23.26 26.87 25.05 25.05C26.83 23.22 29.07 21.80 31.17 20.32C33.28 18.85 35.39 17.30 37.69 16.21C39.98 15.11 42.53 14.54 44.97 13.73C47.40 12.92 49.79 12.27 52.29 11.35C54.80 10.42 57.36 8.66 60.00 8.20C62.64 7.73 65.58 7.83 68.15 8.55C70.72 9.26 73.12 11.12 75.44 12.48C77.76 13.84 80.01 15.15 82.07 16.68C84.13 18.22 86.03 19.96 87.82 21.71C89.60 23.47 91.07 25.45 92.78 27.22C94.50 28.98 96.56 30.42 98.12 32.31C99.67 34.19 101.00 36.35 102.13 38.53C103.27 40.71 103.78 43.12 104.93 45.40C106.09 47.68 107.92 49.80 109.05 52.23C110.18 54.66 111.45 57.37 111.69 60.00Z';

/**
 * The Lac Seal (brand/logo/kalakar-seal*.svg): only on trust moments (README §3). `small` is the K
 * alone, for sizes below about 40 px.
 */
export function Seal({
  small = false,
  ink = 'var(--brand)',
  ground = 'var(--bg)',
  style,
}: {
  small?: boolean;
  ink?: string;
  ground?: string;
  style?: CSSProperties;
}) {
  return (
    <svg viewBox="0 0 120 120" aria-hidden="true" style={{ display: 'block', ...style }}>
      {!small && (
        <defs>
          <path id="kalakar-seal-ring" d="M60 24.5a35.5 35.5 0 1 1-.01 0" />
        </defs>
      )}
      <path d={SEAL_EDGE} style={{ fill: ink }} />
      {small ? (
        <text
          x="60"
          y="82"
          fontWeight="700"
          fontSize="64"
          textAnchor="middle"
          style={{ fill: ground, fontFamily: 'var(--font-display)' }}
        >
          K
        </text>
      ) : (
        <>
          <circle
            cx="60"
            cy="60"
            r="43.5"
            fill="none"
            strokeOpacity=".5"
            strokeWidth=".9"
            style={{ stroke: ground }}
          />
          <circle
            cx="60"
            cy="60"
            r="31"
            fill="none"
            strokeOpacity=".5"
            strokeWidth=".9"
            style={{ stroke: ground }}
          />
          <text
            fontSize="6.2"
            fontWeight="500"
            letterSpacing="1.2"
            style={{ fill: ground, fontFamily: 'var(--font-code)' }}
          >
            <textPath href="#kalakar-seal-ring" textLength="220" lengthAdjust="spacing">
              KALAKAR · MADE BY HAND · VERIFIED ·{' '}
            </textPath>
          </text>
          <text
            x="60"
            y="76.5"
            fontWeight="600"
            fontSize="46"
            textAnchor="middle"
            style={{ fill: ground, fontFamily: 'var(--font-display)' }}
          >
            K
          </text>
        </>
      )}
    </svg>
  );
}
