'use client';

import {
  GIFTING_NOTICE,
  GIFTING_OCCASIONS,
  giftingInput,
  giftingReceipt,
} from '@kalakar/contracts/buyer';
import { Seal } from './brand';
import Link from 'next/link';
import { useRef, useState, type ChangeEvent, type CSSProperties, type SyntheticEvent } from 'react';

interface Fields {
  company: string;
  name: string;
  email: string;
  phone: string;
  occasion: string;
  count: string;
  date: string;
  message: string;
  consent: boolean;
}
type Key = Exclude<keyof Fields, 'message'>;

const BLANK: Fields = {
  company: '',
  name: '',
  email: '',
  phone: '',
  occasion: '',
  count: '',
  date: '',
  message: '',
  consent: false,
};
const WORDS = [
  '',
  'One thing',
  'Two things',
  'Three things',
  'Four things',
  'Five things',
  'Six things',
  'Seven things',
  'Eight things',
];
const OCCASIONS = GIFTING_OCCASIONS;

const todayInIndia = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());

/** The design's checks, word for word (Gifting.dc.html). */
function validate(f: Fields): Partial<Record<Key, string>> {
  const e: Partial<Record<Key, string>> = {};
  if (f.company.trim() === '') e.company = 'Tell us the company name.';
  if (f.name.trim() === '') e.name = 'Tell us who to write back to.';
  if (f.email.trim() === '') e.email = 'We need an email to reply to.';
  else if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(f.email.trim()))
    e.email = 'That email looks incomplete. Check the part after the @.';
  else if (!giftingInput.shape.email.safeParse(f.email).success)
    e.email = 'Use a sample address ending in @example.test.';
  if (new TextEncoder().encode(f.name.trim()).length > 256)
    e.name = 'Please shorten the sample name.';
  if (!giftingInput.shape.phone.safeParse(f.phone).success)
    e.phone = 'Enter a 10-digit mobile number or leave this field blank.';
  if (f.occasion === '') e.occasion = 'Choose an occasion, or “Something else”.';
  if (f.count === '' || Number(f.count) < 1)
    e.count = 'Roughly how many gifts? A best guess is fine.';
  if (f.date === '') e.date = 'When do you need them by?';
  else if (f.date <= todayInIndia()) e.date = 'Pick a date after today.';
  if (!f.consent) e.consent = 'We need your go-ahead to use these details to reply.';
  return e;
}

const label: CSSProperties = {
  font: '500 11px/1 var(--font-body)',
  letterSpacing: 'var(--track-label)',
  textTransform: 'uppercase',
  color: 'var(--text-2)',
};
const field = (bad: boolean): CSSProperties => ({
  width: '100%',
  boxSizing: 'border-box',
  height: '52px',
  padding: '0 14px',
  border: `1px solid ${bad ? 'var(--danger)' : 'var(--line-strong)'}`,
  background: 'var(--surface)',
  font: '400 16px/1 var(--font-body)',
  color: 'var(--text)',
  outline: 'none',
});
const errorText: CSSProperties = { font: '400 13px/1.45 var(--font-body)', color: 'var(--danger)' };

/** Gifting.dc.html. Sample submissions only until the notice is reviewed (0114). */
export function GiftingForm() {
  const [f, setF] = useState<Fields>(BLANK);
  const [tried, setTried] = useState(false);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [receipt, setReceipt] = useState('');
  const nonce = useRef<string | null>(null);
  const e = tried ? validate(f) : {};
  const n = Object.keys(e).length;
  const set =
    (k: keyof Fields) =>
    (ev: ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => {
      const value =
        k === 'consent'
          ? (ev.target as HTMLInputElement).checked
          : k === 'count'
            ? ev.target.value.replace(/\D/g, '').slice(0, 5)
            : ev.target.value;
      setF((s) => ({ ...s, [k]: value }));
      setFailed(false);
    };
  const send = async () => {
    setBusy(true);
    setFailed(false);
    try {
      nonce.current ??= crypto.randomUUID();
      const response = await fetch('/api/buyer/gifting', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        cache: 'no-store',
        body: JSON.stringify({
          ...f,
          count: Number(f.count),
          notice: GIFTING_NOTICE,
          nonce: nonce.current,
        }),
      });
      if (!response.ok) throw new Error('Enquiry unavailable');
      const body: unknown = await response.json();
      setReceipt(giftingReceipt.parse(body).reference);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };
  const submit = (ev: SyntheticEvent) => {
    ev.preventDefault();
    setTried(true);
    if (!busy && Object.keys(validate(f)).length === 0) void send();
  };
  if (receipt !== '')
    return (
      <div
        role="status"
        style={{
          display: 'flex',
          flexDirection: 'column',
          gap: 20,
          padding: 'clamp(28px,4vw,52px)',
          background: 'var(--surface)',
          border: '1px solid var(--line)',
          overflowWrap: 'anywhere',
        }}
      >
        <Seal style={{ width: 76, height: 76 }} />
        <span
          style={{
            font: '400 12px/1.4 var(--font-code)',
            letterSpacing: '.08em',
            color: 'var(--text-3)',
          }}
        >
          Enquiry {receipt}
        </span>
        <h3
          style={{
            margin: 0,
            font: '500 clamp(34px,3.8vw,52px)/1.04 var(--font-display)',
            fontVariationSettings: 'var(--display-axes)',
            letterSpacing: '-.015em',
          }}
        >
          Thank you, {f.name.trim().split(/\s+/)[0]}.
        </h3>
        <p
          style={{
            margin: 0,
            maxWidth: 560,
            font: '400 17px/1.65 var(--font-body)',
            color: 'var(--text-2)',
          }}
        >
          We saved your sample enquiry for about {f.count} gifts. No email will be sent.
        </p>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '14px 28px', paddingTop: 6 }}>
          <Link
            href="/crafts"
            style={{
              paddingBottom: 4,
              borderBottom: '1px solid currentColor',
              font: '500 14px/1 var(--font-body)',
            }}
          >
            Explore the crafts →
          </Link>
          <button
            type="button"
            style={{
              padding: '0 0 4px',
              border: 0,
              borderBottom: '1px solid var(--line-strong)',
              background: 'none',
              font: '500 14px/1 var(--font-body)',
              color: 'var(--text-2)',
            }}
            onClick={() => {
              nonce.current = null;
              setReceipt('');
              setF(BLANK);
              setTried(false);
            }}
          >
            Send another enquiry
          </button>
        </div>
      </div>
    );
  const text = (
    k: 'company' | 'name' | 'email' | 'phone' | 'count',
    id: string,
    title: string,
    extra: Partial<React.InputHTMLAttributes<HTMLInputElement>> = {},
    optional = false,
  ) => (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
      <label htmlFor={id} style={label}>
        {title}
        {optional && (
          <span
            style={{
              textTransform: 'none',
              letterSpacing: '0',
              fontWeight: '400',
              color: 'var(--text-3)',
            }}
          >
            {' '}
            (optional)
          </span>
        )}
      </label>
      <input
        id={id}
        maxLength={k === 'phone' ? 32 : k === 'email' ? 254 : 256}
        value={f[k]}
        onChange={set(k)}
        aria-invalid={e[k] !== undefined}
        style={field(e[k] !== undefined)}
        className="field-focus"
        {...extra}
      />
      {e[k] !== undefined && <span style={errorText}>{e[k]}</span>}
    </div>
  );
  return (
    <form
      onSubmit={submit}
      inert={busy}
      aria-busy={busy}
      noValidate
      style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}
    >
      <p style={{ margin: 0, font: '400 15px/1.55 var(--font-body)', color: 'var(--text-2)' }}>
        Sample form. Use fictional details and an email such as gifts@example.test. No email will be
        sent.
      </p>
      {n > 0 && (
        <div
          role="alert"
          style={{
            display: 'flex',
            gap: '12px',
            alignItems: 'center',
            padding: '14px 16px',
            background: 'var(--danger-bg)',
            color: 'var(--danger)',
            font: '500 14.5px/1.4 var(--font-body)',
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
          {(WORDS[n] ?? `${String(n)} things`) + (n === 1 ? ' needs' : ' need')} a look before we
          can send this.
        </div>
      )}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit,minmax(240px,1fr))',
          gap: '22px 20px',
        }}
      >
        {text('company', 'g-company', 'Company name', { autoComplete: 'off' })}
        {text('name', 'g-name', 'Your name', { autoComplete: 'off' })}
        {text('email', 'g-email', 'Work email', { inputMode: 'email', autoComplete: 'off' })}
        {text('phone', 'g-phone', 'Phone', { inputMode: 'tel', autoComplete: 'off' }, true)}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
          <label htmlFor="g-occasion" style={label}>
            Occasion
          </label>
          <select
            id="g-occasion"
            value={f.occasion}
            onChange={set('occasion')}
            aria-invalid={e.occasion !== undefined}
            style={{ ...field(e.occasion !== undefined), padding: '0 12px' }}
          >
            <option value="">Choose one</option>
            {OCCASIONS.map((o) => (
              <option key={o} value={o}>
                {o}
              </option>
            ))}
          </select>
          {e.occasion !== undefined && <span style={errorText}>{e.occasion}</span>}
        </div>
        {text('count', 'g-count', 'Approximate number of gifts', { inputMode: 'numeric' })}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
          <label htmlFor="g-date" style={label}>
            Date needed
          </label>
          <input
            id="g-date"
            type="date"
            value={f.date}
            onChange={set('date')}
            aria-invalid={e.date !== undefined}
            style={field(e.date !== undefined)}
            className="field-focus"
          />
          {e.date !== undefined && <span style={errorText}>{e.date}</span>}
        </div>
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
        <label htmlFor="g-msg" style={label}>
          Message{' '}
          <span
            style={{
              textTransform: 'none',
              letterSpacing: '0',
              fontWeight: '400',
              color: 'var(--text-3)',
            }}
          >
            (optional)
          </span>
        </label>
        <textarea
          id="g-msg"
          rows={5}
          maxLength={1024}
          value={f.message}
          onChange={set('message')}
          placeholder="Who the gifts are for, a budget per gift, anything we should know."
          className="field-focus"
          style={{
            width: '100%',
            boxSizing: 'border-box',
            padding: '14px',
            border: '1px solid var(--line-strong)',
            background: 'var(--surface)',
            font: '400 16px/1.55 var(--font-body)',
            color: 'var(--text)',
            outline: 'none',
            resize: 'vertical',
          }}
        />
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
        <label
          style={{ display: 'flex', gap: '12px', alignItems: 'flex-start', cursor: 'pointer' }}
        >
          <input
            type="checkbox"
            checked={f.consent}
            onChange={set('consent')}
            style={{
              flex: 'none',
              width: '20px',
              height: '20px',
              margin: '1px 0 0',
              accentColor: 'var(--action)',
            }}
          />
          <span style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
            <span style={{ font: '400 15px/1.5 var(--font-body)' }}>{GIFTING_NOTICE}</span>
            <span
              style={{
                font: '400 12.5px/1.55 var(--font-body)',
                color: 'var(--text-3)',
                textWrap: 'pretty',
              }}
            >
              Use invented details only. This sample won’t send an email or make a call. See the{' '}
              <Link href="/privacy">privacy notice</Link>.
            </span>
          </span>
        </label>
        {e.consent !== undefined && (
          <span style={{ ...errorText, paddingLeft: '32px' }}>{e.consent}</span>
        )}
      </div>
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          gap: '14px 24px',
          paddingTop: '4px',
        }}
      >
        <button
          type="submit"
          className="action-button"
          style={{
            minHeight: '56px',
            padding: '0 34px',
            border: '0',
            background: 'var(--action)',
            color: 'var(--on-action)',
            font: '500 12px/1 var(--font-body)',
            letterSpacing: 'var(--track-label)',
            textTransform: 'uppercase',
            whiteSpace: 'nowrap',
            transition: 'background var(--dur-base) var(--ease-out)',
          }}
        >
          {busy ? 'Sending…' : 'Send enquiry'}
        </button>
        <span style={{ font: '400 13px/1.5 var(--font-body)', color: 'var(--text-3)' }}>
          Sample enquiry only.
        </span>
      </div>
      {failed && (
        <div
          role="status"
          style={{
            display: 'flex',
            gap: '12px',
            alignItems: 'flex-start',
            padding: '14px 16px',
            background: 'var(--sunken)',
            border: '1px solid var(--line-strong)',
            font: '400 14.5px/1.5 var(--font-body)',
            color: 'var(--text-2)',
          }}
        >
          We couldn’t confirm your enquiry. Check the sample details and try again.
        </div>
      )}
    </form>
  );
}
