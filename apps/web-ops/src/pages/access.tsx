import { useState, type ChangeEvent, type SubmitEvent } from 'react';
import { call, codeOf, problemOf } from '../api.js';
import { short } from '../kh.js';
import { Mark, Notice } from '../parts.js';
import { A } from '../router.js';

// Hub Access.dc.html: the sign-in gate, and the page-not-found and error pages inside the shell.
const NOTICES: Readonly<Record<string, readonly ['info' | 'error', string, string]>> = {
  ended: ['info', 'Your session has ended. Sign in again.', ''],
  signedout: ['info', 'You’ve signed out.', ''],
};

export function SignIn({
  notice,
  onSignedIn,
}: {
  readonly notice: string;
  readonly onSignedIn: () => void;
}) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState<readonly ['error', string, string, string] | null>(null);
  const set =
    (to: (value: string) => void, digits = false) =>
    (event: ChangeEvent<HTMLInputElement>) => {
      const typed = event.currentTarget.value;
      to(digits ? typed.replace(/\D/g, '').slice(0, 6) : typed);
      setRefused(null);
    };
  const signIn = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (email === '' || password === '' || !/^\d{6}$/.test(code)) {
      setRefused([
        'error',
        'Those details didn’t match an active account.',
        'AUTH.INVALID_CREDENTIALS',
        '',
      ]);
      return;
    }
    setBusy(true);
    call('signIn', { email, password, code })
      .then(onSignedIn)
      .catch((error: unknown) => {
        const said = problemOf(error);
        const refusedHere = codeOf(error) === 'AUTH.REFUSED';
        setRefused([
          'error',
          refusedHere ? 'Those details didn’t match an active account.' : said.title,
          said.code,
          short(said.ref),
        ]);
        setCode('');
      })
      .finally(() => {
        setBusy(false);
      });
  };
  const shown = refused ?? (NOTICES[notice] === undefined ? null : [...NOTICES[notice], '']);
  const field = {
    height: 'var(--ctl-xl)',
    boxSizing: 'border-box' as const,
    padding: '0 14px',
    border: '1.5px solid var(--line-strong)',
    background: 'var(--surface)',
    font: '400 17px/1 var(--font-body)',
    color: 'var(--text)',
    outline: 'none',
  };
  const label = { font: '500 13.5px/1.3 var(--font-body)', color: 'var(--text-2)' };
  return (
    <div
      data-screen-label="Hub · Sign in"
      style={{
        minHeight: '100vh',
        background: 'var(--bg)',
        color: 'var(--text)',
        fontFamily: 'var(--font-body)',
      }}
    >
      <div style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column' }}>
        <div
          style={{
            height: '56px',
            display: 'flex',
            alignItems: 'center',
            gap: '10px',
            padding: '0 16px',
            background: 'var(--chrome)',
            color: 'var(--on-chrome)',
          }}
        >
          <Mark ink="#F5F0E7" style={{ width: '24px', height: '24px' }} />
          <span
            style={{
              font: '500 12px/1 var(--font-code)',
              letterSpacing: '.18em',
              textTransform: 'uppercase',
            }}
          >
            Hub
          </span>
        </div>
        <main
          style={{
            flex: '1',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '20px 16px',
          }}
        >
          <form
            onSubmit={signIn}
            aria-label="Sign in"
            style={{
              width: 'min(420px,100%)',
              display: 'flex',
              flexDirection: 'column',
              gap: '16px',
            }}
          >
            <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
              <span
                style={{
                  font: '500 10.5px/1.3 var(--font-code)',
                  letterSpacing: '.12em',
                  textTransform: 'uppercase',
                  color: 'var(--text-3)',
                }}
              >
                Kalakar hub
              </span>
              <h1
                style={{
                  margin: '0',
                  font: '500 34px/1.05 var(--font-display)',
                  fontVariationSettings: 'var(--display-axes)',
                }}
              >
                Sign in
              </h1>
            </div>
            {shown !== null && (
              <Notice tone={shown[0]} title={shown[1]} code={shown[2]} refNo={shown[3]} />
            )}
            <label style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
              <span style={label}>Email</span>
              <input
                type="email"
                autoComplete="username"
                value={email}
                onChange={set(setEmail)}
                className="kh-input"
                style={field}
              />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
              <span style={label}>Password</span>
              <input
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={set(setPassword)}
                className="kh-input"
                style={field}
              />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
              <span style={label}>Authenticator code</span>
              <input
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                placeholder="6 digits"
                value={code}
                onChange={set(setCode, true)}
                className="kh-input"
                style={{ ...field, font: '500 22px/1 var(--font-code)', letterSpacing: '.3em' }}
              />
            </label>
            <button
              type="submit"
              disabled={busy}
              style={{
                height: 'var(--ctl-xl)',
                border: '0',
                background: 'var(--primary)',
                color: 'var(--on-primary)',
                font: '600 16px/1 var(--font-body)',
              }}
            >
              {busy ? 'Signing in…' : 'Sign in'}
            </button>
            <span style={{ font: '400 13px/1.5 var(--font-body)', color: 'var(--text-3)' }}>
              Uses your Kalakar staff account. Lost your authenticator? Ask the hub lead.
            </span>
          </form>
        </main>
      </div>
    </div>
  );
}

/** Not found (404) or an error of ours (500), inside the shell. */
export function Trouble({
  kind,
  address,
  code,
  refNo,
}: {
  readonly kind: 'notfound' | 'error';
  readonly address?: string;
  readonly code?: string;
  readonly refNo: string;
}) {
  const error = kind === 'error';
  return (
    <main
      data-screen-label={error ? 'Hub · Error' : 'Hub · Page not found'}
      style={{
        flex: '1',
        minWidth: '0',
        maxWidth: '760px',
        boxSizing: 'border-box',
        padding: 'clamp(28px,6vw,72px) var(--pad)',
        display: 'flex',
        flexDirection: 'column',
        gap: '16px',
      }}
    >
      <span
        style={{
          font: '500 11px/1.3 var(--font-code)',
          letterSpacing: '.12em',
          textTransform: 'uppercase',
          color: error ? 'var(--danger)' : 'var(--text-3)',
        }}
      >
        {error ? 'Error · 500' : 'Not found · 404'}
      </span>
      <h1
        style={{
          margin: '0',
          font: '500 clamp(30px,4vw,44px)/1.05 var(--font-display)',
          fontVariationSettings: 'var(--display-axes)',
        }}
      >
        {error ? 'Something went wrong on our side.' : 'There’s no page here.'}
      </h1>
      <p
        style={{
          margin: '0',
          font: '400 16px/1.6 var(--font-body)',
          color: 'var(--text-2)',
          textWrap: 'pretty',
        }}
      >
        {error
          ? 'Nothing you scanned was lost, and nothing was changed. Try again; if it keeps happening, tell the hub lead with the reference below.'
          : 'The address may be mistyped. To find a piece, scan its tag from any screen.'}
      </p>
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'auto minmax(0,1fr)',
          gap: '6px 16px',
          padding: '12px 14px',
          background: 'var(--surface)',
          border: '1px solid var(--line)',
          font: '400 13px/1.5 var(--font-code)',
          color: 'var(--text-2)',
        }}
      >
        <span style={{ color: 'var(--text-3)' }}>{error ? 'Code' : 'Address'}</span>
        <span style={{ wordBreak: 'break-all' }}>
          {error ? (code ?? 'HUB.UNEXPECTED') : address}
        </span>
        {refNo !== '' && (
          <>
            <span style={{ color: 'var(--text-3)' }}>Reference</span>
            <span style={{ wordBreak: 'break-all' }}>{refNo}</span>
          </>
        )}
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
        {error && (
          <button
            type="button"
            onClick={() => {
              window.location.reload();
            }}
            style={{
              height: 'var(--ctl-xl)',
              padding: '0 20px',
              border: '0',
              background: 'var(--primary)',
              color: 'var(--on-primary)',
              font: '600 15.5px/1 var(--font-body)',
            }}
          >
            Try again
          </button>
        )}
        <A
          href="/"
          style={{
            height: 'var(--ctl-xl)',
            display: 'flex',
            alignItems: 'center',
            padding: '0 20px',
            border: '1.5px solid var(--line-strong)',
            color: 'var(--text)',
            font: '500 15.5px/1 var(--font-body)',
          }}
        >
          Go to Today
        </A>
      </div>
    </main>
  );
}
