import type { Metadata } from 'next';
import Link from 'next/link';

export const metadata: Metadata = { title: 'Sign in' };

/**
 * Sign In.dc.html, signed out (README §8, 13): Google only. The Google client does not exist yet
 * (task 1.12), so the button is shown and cannot be pressed. Stage 1 has no bag, so only the line
 * about orders is kept; the sample maker's quote is not shown (decision 0070).
 */
export default function SignIn() {
  return (
    <section
      data-screen-label="Sign in"
      style={{
        maxWidth: 'var(--page-max)',
        margin: '0 auto',
        padding: 'clamp(24px,4vw,64px) var(--gutter) clamp(72px,9vw,128px)',
        display: 'flex',
        flexWrap: 'wrap',
        gap: 'clamp(32px,6vw,96px)',
        alignItems: 'stretch',
      }}
    >
      <div
        style={{
          flex: '1 1 380px',
          minWidth: '0',
          position: 'relative',
          minHeight: 'clamp(260px,42vw,620px)',
          background: 'linear-gradient(160deg,#CDBDA6,#A99377)',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'flex-end',
          padding: 'clamp(20px,3vw,36px)',
          boxSizing: 'border-box',
        }}
      >
        <span
          style={{
            position: 'absolute',
            left: '14px',
            top: '13px',
            font: '400 10.5px/1 var(--font-code)',
            color: 'var(--ink-700)',
          }}
        >
          photo · a maker’s hands, mid-stitch
        </span>
      </div>
      <div
        style={{
          flex: '1 1 380px',
          minWidth: '0',
          maxWidth: '520px',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'center',
          gap: '24px',
        }}
      >
        <span
          style={{
            font: '500 11px/1 var(--font-body)',
            letterSpacing: 'var(--track-label)',
            textTransform: 'uppercase',
            color: 'var(--brand)',
          }}
        >
          Sign in
        </span>
        <h1
          style={{
            margin: '0',
            font: '500 clamp(44px,5.6vw,84px)/.98 var(--font-display)',
            fontVariationSettings: 'var(--display-axes)',
            letterSpacing: '-.02em',
            textWrap: 'balance',
          }}
        >
          Sign in to Kalakar.
        </h1>
        <p
          style={{
            margin: '0',
            maxWidth: '460px',
            font: '400 clamp(16px,1.3vw,18px)/1.65 var(--font-body)',
            color: 'var(--text-2)',
            textWrap: 'pretty',
          }}
        >
          Kalakar signs you in with Google, so there’s no password to remember and no account form
          to fill in.
        </p>
        <button
          type="button"
          disabled
          aria-disabled="true"
          style={{
            alignSelf: 'stretch',
            maxWidth: '420px',
            minHeight: '58px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '14px',
            padding: '0 24px',
            border: '1px solid var(--text)',
            background: 'var(--surface)',
            color: 'var(--text)',
            font: '500 15px/1 var(--font-body)',
            cursor: 'not-allowed',
            opacity: 0.6,
          }}
        >
          <span
            style={{
              width: '26px',
              height: '26px',
              flex: 'none',
              borderRadius: '50%',
              border: '1px solid var(--line-strong)',
              background: 'var(--bg)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              font: '600 13px/1 var(--font-body)',
            }}
          >
            G
          </span>
          Continue with Google
        </button>
        <ul
          style={{
            margin: '0',
            padding: '18px 0 0',
            listStyle: 'none',
            display: 'flex',
            flexDirection: 'column',
            gap: '10px',
            maxWidth: '460px',
            borderTop: '1px solid var(--line)',
          }}
        >
          <li
            style={{
              display: 'flex',
              gap: '12px',
              font: '400 14.5px/1.5 var(--font-body)',
              color: 'var(--text-2)',
            }}
          >
            <span style={{ color: 'var(--brand)' }}>—</span>You only need to sign in to place an
            order.
          </li>
        </ul>
        <span style={{ font: '400 12.5px/1.5 var(--font-body)', color: 'var(--text-3)' }}>
          By continuing you accept our <Link href="/privacy">privacy notice</Link>.
        </span>
      </div>
    </section>
  );
}
