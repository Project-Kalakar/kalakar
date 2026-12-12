'use client';

import { useRouter } from 'next/navigation';
import { useState, type SyntheticEvent } from 'react';
import { code as grouped, norm } from '../lib/format';
import { Seal } from './brand';

/** Home.dc.html's verify band: a code that formats as it is typed, then the Verify page. */
export function VerifyBand({ sample }: { sample: string | null }) {
  const router = useRouter();
  const [value, setValue] = useState('');
  const [note, setNote] = useState('');
  const shownSample = sample === null ? null : grouped(sample);
  const submit = (e: SyntheticEvent) => {
    e.preventDefault();
    const c = norm(value);
    if (c.length < 12) {
      setNote(
        c.length > 0
          ? `That is ${String(c.length)} characters. Codes have 12, in three groups of four.`
          : shownSample === null
            ? 'Codes have 12 characters, in three groups of four.'
            : `Try the sample code: ${shownSample}`,
      );
      return;
    }
    router.push(`/verify/${c}`);
  };
  return (
    <section
      data-screen-label="Verify"
      style={{ background: 'var(--trust)', color: 'var(--on-trust)' }}
    >
      <div
        style={{
          maxWidth: 'var(--page-max)',
          margin: '0 auto',
          padding: 'clamp(64px,8vw,112px) var(--gutter)',
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          gap: 'clamp(36px,6vw,96px)',
        }}
      >
        <div
          data-reveal=""
          style={{
            flex: '1 1 420px',
            minWidth: '0',
            display: 'flex',
            alignItems: 'flex-start',
            gap: 'clamp(20px,3vw,36px)',
          }}
        >
          <Seal
            ink="#6A1525"
            ground="#F5F0E7"
            style={{
              width: 'clamp(76px,8vw,112px)',
              height: 'clamp(76px,8vw,112px)',
              flex: 'none',
            }}
          />
          <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
            <h2
              style={{
                margin: '0',
                font: '500 clamp(34px,4vw,56px)/1.02 var(--font-display)',
                fontVariationSettings: 'var(--display-axes)',
                letterSpacing: '-.015em',
              }}
            >
              Every tag tells the truth.
            </h2>
            <p
              style={{
                margin: '0',
                maxWidth: '460px',
                font: '400 16px/1.65 var(--font-body)',
                color: 'var(--peacock-100)',
                textWrap: 'pretty',
              }}
            >
              Each piece carries a tag with a 12-character code. Enter it here, or scan the tag, to
              see who made it and every step it took to reach you.
            </p>
          </div>
        </div>
        <form
          data-reveal=""
          data-delay="1"
          onSubmit={submit}
          style={{
            flex: '1 1 360px',
            minWidth: '0',
            display: 'flex',
            flexDirection: 'column',
            gap: '12px',
          }}
        >
          <label
            htmlFor="home-code"
            style={{
              font: '500 11px/1 var(--font-body)',
              letterSpacing: 'var(--track-label)',
              textTransform: 'uppercase',
              color: 'var(--peacock-100)',
            }}
          >
            Verification code
          </label>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px' }}>
            <input
              id="home-code"
              value={value}
              onChange={(e) => {
                const c = norm(e.target.value);
                setValue(c === '' ? '' : grouped(c));
                setNote('');
              }}
              placeholder="XXXX-XXXX-XXXX"
              autoComplete="off"
              spellCheck={false}
              inputMode="text"
              className="on-trust-focus"
              style={{
                flex: '1 1 220px',
                minWidth: '0',
                height: '58px',
                boxSizing: 'border-box',
                padding: '0 18px',
                border: '1px solid rgba(245,240,231,.45)',
                background: 'rgba(18,59,60,.35)',
                color: 'var(--on-trust)',
                font: '400 22px/1 var(--font-code)',
                letterSpacing: '.12em',
                textTransform: 'uppercase',
                outline: 'none',
              }}
            />
            <button
              type="submit"
              style={{
                flex: 'none',
                height: '58px',
                padding: '0 28px',
                border: '0',
                background: 'var(--on-trust)',
                color: 'var(--trust)',
                font: '500 12px/1 var(--font-body)',
                letterSpacing: 'var(--track-label)',
                textTransform: 'uppercase',
              }}
            >
              Verify
            </button>
          </div>
          <span
            role="status"
            style={{
              minHeight: '20px',
              font: '400 13.5px/1.5 var(--font-body)',
              color: 'var(--peacock-100)',
            }}
          >
            {note !== ''
              ? note
              : `Letters I, L, O and U are never used, so you can’t mix them up.${shownSample === null ? '' : ` Sample: ${shownSample}`}`}
          </span>
        </form>
      </div>
    </section>
  );
}
