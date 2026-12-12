'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type SyntheticEvent, type ReactNode } from 'react';
import { code as grouped, norm } from '../lib/format';
import { Seal } from './brand';

type Problem = { kind: 'short'; n: number } | { kind: 'mistyped' } | { kind: 'not_found' };

const MESSAGES = {
  mistyped: [
    'That code doesn’t check out.',
    'One character is probably mistyped. Check it against the tag, character by character; codes are checked as you submit, so most slips are caught.',
  ],
  not_found: [
    'No piece has this code.',
    'The code is well formed, but it isn’t on our record. If it came from a Kalakar tag, write to us and we’ll look into it.',
  ],
} as const;

/**
 * Verify.dc.html, entering a code (README §8, 07): a 64 px DM Mono field that formats to
 * XXXX-XXXX-XXXX as it is typed, a 12-character bar, and the three messages. The check symbol is
 * checked by the server (DM-07 §04), never by the prototype's stand-in.
 */
export function VerifyForm({
  initial = '',
  problem = null,
  sample,
}: {
  initial?: string;
  problem?: 'mistyped' | 'not_found' | null;
  sample: string | null;
}) {
  const router = useRouter();
  const [input, setInput] = useState(initial === '' ? '' : grouped(norm(initial)));
  const [res, setRes] = useState<Problem | null>(problem === null ? null : { kind: problem });
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (problem !== null) field.current?.focus();
  }, [problem]);
  const c = norm(input);
  const err = res !== null;
  const submit = (e: SyntheticEvent) => {
    e.preventDefault();
    if (c.length < 12) {
      setRes({ kind: 'short', n: c.length });
      return;
    }
    router.push(`/verify/${c}`);
  };
  const title =
    res === null
      ? ''
      : res.kind === 'short'
        ? `That’s ${String(res.n)} characters.`
        : MESSAGES[res.kind][0];
  const line =
    res === null
      ? ''
      : res.kind === 'short'
        ? 'Codes have 12, in three groups of four.'
        : MESSAGES[res.kind][1];
  return (
    <section
      data-screen-label="Verify · enter a code"
      style={{
        maxWidth: 'var(--page-max)',
        margin: '0 auto',
        padding: 'clamp(48px,8vw,120px) var(--gutter) clamp(72px,9vw,128px)',
        display: 'flex',
        flexWrap: 'wrap',
        gap: 'clamp(40px,7vw,112px)',
        alignItems: 'center',
      }}
    >
      <div
        style={{
          flex: '1.2 1 460px',
          minWidth: '0',
          display: 'flex',
          flexDirection: 'column',
          gap: '24px',
        }}
      >
        <Seal ink="#6A1525" ground="#F5F0E7" style={{ width: '88px', height: '88px' }} />
        <h1
          style={{
            margin: '0',
            font: '500 clamp(44px,6vw,88px)/.98 var(--font-display)',
            fontVariationSettings: 'var(--display-axes)',
            letterSpacing: '-.02em',
          }}
        >
          Verify a tag
        </h1>
        <p
          style={{
            margin: '0',
            maxWidth: '520px',
            font: '400 clamp(16px,1.3vw,18px)/1.65 var(--font-body)',
            color: 'var(--text-2)',
            textWrap: 'pretty',
          }}
        >
          Enter the 12-character code from the tag or the story card to see who made the piece and
          every step it took to reach you.
        </p>
        <form
          onSubmit={submit}
          style={{ display: 'flex', flexDirection: 'column', gap: '12px', maxWidth: '560px' }}
        >
          <label
            htmlFor="vcode"
            style={{
              font: '500 11px/1 var(--font-body)',
              letterSpacing: 'var(--track-label)',
              textTransform: 'uppercase',
              color: 'var(--text-3)',
            }}
          >
            Verification code
          </label>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px' }}>
            <input
              id="vcode"
              ref={field}
              value={input}
              onChange={(e) => {
                const v = norm(e.target.value);
                setInput(v === '' ? '' : grouped(v));
                setRes(null);
              }}
              placeholder="XXXX-XXXX-XXXX"
              autoComplete="off"
              spellCheck={false}
              aria-invalid={err}
              aria-describedby="vnote"
              className="field-focus-trust"
              style={{
                flex: '1 1 260px',
                minWidth: '0',
                height: '64px',
                boxSizing: 'border-box',
                padding: '0 20px',
                border: `1.5px solid ${err ? 'var(--danger)' : 'var(--line-strong)'}`,
                background: 'var(--surface)',
                font: '400 clamp(20px,2.2vw,26px)/1 var(--font-code)',
                letterSpacing: '.14em',
                textTransform: 'uppercase',
                outline: 'none',
              }}
            />
            <button
              type="submit"
              className="trust-button"
              style={{
                flex: 'none',
                height: '64px',
                padding: '0 30px',
                border: '0',
                background: 'var(--trust)',
                color: 'var(--on-trust)',
                font: '500 12px/1 var(--font-body)',
                letterSpacing: 'var(--track-label)',
                textTransform: 'uppercase',
              }}
            >
              Verify
            </button>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <div style={{ flex: '1', height: '2px', background: 'var(--line)' }}>
              <div
                style={{
                  height: '100%',
                  width: `${String((c.length / 12) * 100)}%`,
                  background: err
                    ? 'var(--danger)'
                    : c.length === 12
                      ? 'var(--trust)'
                      : 'var(--text-3)',
                  transition: 'width var(--dur-base) var(--ease-out)',
                }}
              />
            </div>
            <span style={{ font: '400 12px/1 var(--font-code)', color: 'var(--text-3)' }}>
              {c.length} / 12
            </span>
          </div>
          {err ? (
            <div
              id="vnote"
              role="alert"
              style={{
                display: 'flex',
                gap: '12px',
                alignItems: 'flex-start',
                padding: '14px 16px',
                background: 'var(--danger-bg)',
                color: 'var(--danger)',
              }}
            >
              <span
                style={{
                  flex: 'none',
                  width: '20px',
                  height: '20px',
                  borderRadius: '50%',
                  border: '1.5px solid currentColor',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  font: '600 12px/1 var(--font-body)',
                }}
              >
                !
              </span>
              <span style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                <span style={{ font: '500 14.5px/1.4 var(--font-body)' }}>{title}</span>
                <span style={{ font: '400 13.5px/1.5 var(--font-body)', color: 'var(--text-2)' }}>
                  {line}
                </span>
              </span>
            </div>
          ) : (
            <span
              id="vnote"
              style={{ font: '400 13px/1.55 var(--font-body)', color: 'var(--text-3)' }}
            >
              We tidy as you type: O becomes 0, I and L become 1. Codes never use I, L, O or U.{' '}
              {sample !== null && (
                <button
                  type="button"
                  onClick={() => {
                    setInput(grouped(sample));
                    setRes(null);
                  }}
                  style={{
                    padding: '0',
                    border: '0',
                    background: 'none',
                    font: 'inherit',
                    color: 'var(--trust)',
                    textDecoration: 'underline',
                    textUnderlineOffset: '3px',
                  }}
                >
                  Try a sample code
                </button>
              )}
            </span>
          )}
        </form>
      </div>
      <div style={{ flex: '1 1 300px', minWidth: '0', display: 'flex', justifyContent: 'center' }}>
        <div style={{ display: 'flex', alignItems: 'flex-end', gap: 'clamp(20px,3vw,36px)' }}>
          <div
            style={{
              position: 'relative',
              width: '150px',
              height: '236px',
              boxSizing: 'border-box',
              padding: '38px 12px 14px',
              background: 'var(--surface)',
              borderRadius: '10px 10px 18px 18px',
              boxShadow: '0 1px 0 rgba(30,23,21,.08),0 24px 40px -26px rgba(30,23,21,.55)',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: '11px',
              transform: 'rotate(-4deg)',
            }}
          >
            <span
              style={{
                position: 'absolute',
                top: '13px',
                left: '68px',
                width: '14px',
                height: '14px',
                borderRadius: '50%',
                background: 'var(--bg)',
                boxShadow: 'inset 0 0 0 1.5px var(--line-strong)',
              }}
            />
            <Seal small ink="#6A1525" ground="#F5F0E7" style={{ width: '34px', height: '34px' }} />
            <span
              style={{
                font: '500 8.5px/1 var(--font-code)',
                letterSpacing: '.2em',
                whiteSpace: 'nowrap',
              }}
            >
              SCAN TO VERIFY
            </span>
            <div
              style={{
                width: '76px',
                height: '76px',
                background:
                  'conic-gradient(#1E1715 25%,#FBF8F3 0 50%,#1E1715 0 75%,#FBF8F3 0) 0 0/9.5px 9.5px',
              }}
            />
            <span
              style={{
                font: '500 10px/1 var(--font-code)',
                letterSpacing: '.04em',
                whiteSpace: 'nowrap',
                padding: '4px 6px',
                background: 'var(--trust-bg)',
                color: 'var(--trust)',
              }}
            >
              {sample === null ? 'XXXX-XXXX-XXXX' : grouped(sample)}
            </span>
          </div>
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: '8px',
              maxWidth: '180px',
              paddingBottom: '12px',
            }}
          >
            <span
              style={{
                font: '500 11px/1 var(--font-body)',
                letterSpacing: 'var(--track-label)',
                textTransform: 'uppercase',
                color: 'var(--text-3)',
              }}
            >
              Where to find it
            </span>
            <span
              style={{
                font: '400 14px/1.55 var(--font-body)',
                color: 'var(--text-2)',
                textWrap: 'pretty',
              }}
            >
              On the tag tied to every piece, under the QR code, and again on the story card in the
              parcel.
            </span>
          </div>
        </div>
      </div>
    </section>
  );
}

/** The certificate's arrival and its seal's stamp (README §4), off with reduced motion. */
export function Certificate({ children }: { children: ReactNode }) {
  const cert = useRef<HTMLElement>(null);
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const ease = 'cubic-bezier(.16,1,.3,1)';
    cert.current?.animate(
      [
        { opacity: 0, transform: 'translateY(28px)' },
        { opacity: 1, transform: 'none' },
      ],
      {
        duration: 900,
        easing: ease,
      },
    );
    cert.current?.querySelector('[data-stamp]')?.animate(
      [
        { opacity: 0, transform: 'scale(1.6) rotate(-18deg)' },
        { opacity: 1, transform: 'scale(.94) rotate(0)', offset: 0.75 },
        { opacity: 1, transform: 'scale(1)' },
      ],
      { duration: 760, delay: 520, easing: ease, fill: 'backwards' },
    );
  }, []);
  return (
    <article
      ref={cert}
      style={{
        background: 'var(--surface)',
        border: '1px solid var(--line)',
        boxShadow: 'var(--shadow-lift)',
      }}
    >
      {children}
    </article>
  );
}
