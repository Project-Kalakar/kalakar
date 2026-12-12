'use client';

import Link from 'next/link';

/**
 * Info.dc.html?page=error. In stage 1 there is no bag or hold to reassure about, so only the
 * shortlist is mentioned; the reference is the error's own digest, when there is one.
 */
export default function ErrorPage({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <section
      data-screen-label="Error"
      style={{
        maxWidth: 'var(--page-max)',
        margin: '0 auto',
        padding: 'clamp(56px,9vw,150px) var(--gutter) clamp(80px,10vw,144px)',
      }}
    >
      <div style={{ maxWidth: '760px', display: 'flex', flexDirection: 'column', gap: '22px' }}>
        <span
          style={{
            font: '400 12px/1 var(--font-code)',
            letterSpacing: '.12em',
            textTransform: 'uppercase',
            color: 'var(--danger)',
          }}
        >
          Something went wrong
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
          Something came loose <i style={{ fontWeight: '400' }}>on our side.</i>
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
          It isn’t you. Try again in a moment; your shortlist is safe on this device.
        </p>
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            gap: '14px 28px',
            paddingTop: '4px',
          }}
        >
          <button
            type="button"
            onClick={reset}
            style={{
              minHeight: '52px',
              padding: '0 26px',
              border: '0',
              background: 'var(--text)',
              color: 'var(--bg)',
              font: '500 12px/1 var(--font-body)',
              letterSpacing: 'var(--track-label)',
              textTransform: 'uppercase',
              whiteSpace: 'nowrap',
            }}
            className="ink-button"
          >
            Try again
          </button>
          <Link
            href="/"
            style={{
              whiteSpace: 'nowrap',
              paddingBottom: '4px',
              borderBottom: '1px solid currentColor',
              font: '500 14px/1 var(--font-body)',
            }}
          >
            Go to the home page →
          </Link>
        </div>
        {error.digest !== undefined && (
          <span
            style={{
              paddingTop: '18px',
              borderTop: '1px solid var(--line)',
              font: '400 12.5px/1.5 var(--font-code)',
              letterSpacing: '.04em',
              color: 'var(--text-3)',
            }}
          >
            Reference {error.digest} · quote it if you write to us
          </span>
        )}
      </div>
    </section>
  );
}
