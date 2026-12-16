'use client';

import type { BuyerSignInProblem } from '@kalakar/contracts/buyer';
import Link from 'next/link';
import { useState, type CSSProperties } from 'react';
import { useBuyer } from './buyer-session';

/** What went wrong, in the page's own words (decision 0091, to be confirmed). */
const PROBLEM_WORDS: Readonly<Record<BuyerSignInProblem, string>> = {
  cancelled: 'You came back from Google without signing in.',
  expired: 'That sign-in took too long, or began in another tab. Please try again.',
  refused: 'Google could not confirm the sign-in. Please try again.',
  unavailable: 'Google could not be reached just now. Please try again in a moment.',
  unverified: 'Google has not verified this email address, so it cannot be used to sign in.',
  'not-a-buyer':
    'This address belongs to a Kalakar staff account. Please use another Google account to shop.',
  'other-google': 'Another Google account already signs in with this address.',
  off: 'Signing in is not available yet.',
};

const column: CSSProperties = {
  flex: '1 1 380px',
  minWidth: '0',
  maxWidth: '520px',
  display: 'flex',
  flexDirection: 'column',
  justifyContent: 'center',
  gap: '24px',
};
const eyebrow = (color: string): CSSProperties => ({
  font: '500 11px/1 var(--font-body)',
  letterSpacing: 'var(--track-label)',
  textTransform: 'uppercase',
  color,
});
const heading: CSSProperties = {
  margin: '0',
  font: '500 clamp(44px,5.6vw,84px)/.98 var(--font-display)',
  fontVariationSettings: 'var(--display-axes)',
  letterSpacing: '-.02em',
  textWrap: 'balance',
};
const line: CSSProperties = {
  display: 'flex',
  gap: '12px',
  font: '400 14.5px/1.5 var(--font-body)',
  color: 'var(--text-2)',
};

/** Sign In.dc.html's right-hand column: signed out, or signed in. */
export function SignInPanel({
  next,
  problem,
}: {
  readonly next: string;
  readonly problem: BuyerSignInProblem | null;
}) {
  const { state, signOut } = useBuyer();
  const [busy, setBusy] = useState(false);
  const fromCheckout = next.startsWith('/checkout');
  const start = `/api/buyer/auth/google/start?${new URLSearchParams({ return: next }).toString()}`;

  if (state.kind === 'signed-in') {
    return (
      <div style={column} data-screen-state="signed-in">
        <span style={eyebrow('var(--trust)')}>Signed in</span>
        <h1 style={heading}>
          Welcome<i style={{ fontWeight: 400 }}>.</i>
        </h1>
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            gap: '12px 26px',
          }}
        >
          <Link
            href="/"
            style={{
              minHeight: '52px',
              display: 'flex',
              alignItems: 'center',
              padding: '0 24px',
              background: 'var(--text)',
              color: 'var(--bg)',
              font: '500 12px/1 var(--font-body)',
              letterSpacing: 'var(--track-label)',
              textTransform: 'uppercase',
              whiteSpace: 'nowrap',
            }}
          >
            Keep browsing
          </Link>
          <button
            type="button"
            onClick={() => {
              void signOut();
            }}
            style={{
              padding: '0 0 4px',
              border: '0',
              borderBottom: '1px solid var(--line-strong)',
              background: 'none',
              font: '500 14px/1 var(--font-body)',
              color: 'var(--text-2)',
              whiteSpace: 'nowrap',
              cursor: 'pointer',
            }}
          >
            Sign out
          </button>
        </div>
      </div>
    );
  }

  return (
    <div style={column} data-screen-state="signed-out">
      <span style={eyebrow('var(--brand)')}>{fromCheckout ? 'Checkout' : 'Sign in'}</span>
      <h1 style={heading}>
        {fromCheckout ? 'One step before it’s yours.' : 'Sign in to Kalakar.'}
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
        Kalakar signs you in with Google, so there’s no password to remember and no account form to
        fill in.
      </p>
      {problem === null ? null : (
        <p
          role="alert"
          style={{
            margin: '0',
            maxWidth: '460px',
            padding: '14px 16px',
            border: '1px solid var(--line-strong)',
            background: 'var(--surface)',
            font: '400 14.5px/1.5 var(--font-body)',
            color: 'var(--text)',
          }}
        >
          {PROBLEM_WORDS[problem]}
        </p>
      )}
      <a
        href={start}
        onClick={() => {
          setBusy(true);
        }}
        aria-busy={busy}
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
          cursor: busy ? 'wait' : 'pointer',
          textDecoration: 'none',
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
        {busy ? 'Connecting to Google…' : 'Continue with Google'}
      </a>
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
        <li style={line}>
          <span style={{ color: 'var(--brand)' }}>—</span>You only need to sign in to place an
          order.
        </li>
      </ul>
      <span style={{ font: '400 12.5px/1.5 var(--font-body)', color: 'var(--text-3)' }}>
        By continuing you accept our <Link href="/privacy">privacy notice</Link>.
      </span>
    </div>
  );
}
