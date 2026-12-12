'use client';

import Link from 'next/link';
import { useState, type ChangeEvent, type CSSProperties, type SyntheticEvent } from 'react';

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
const OCCASIONS = [
  'Diwali',
  'Year-end thank-you',
  'Client gift',
  'Employee milestone',
  'Event or offsite',
  'Something else',
];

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
  const ph = f.phone.replace(/[\s-]/g, '').replace(/^\+?91/, '');
  if (ph !== '' && !/^\d{10}$/.test(ph))
    e.phone = 'Phone numbers have 10 digits. Or leave it blank; it’s optional.';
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

/**
 * The enquiry form (Gifting.dc.html): every field and check as designed. No data model holds a
 * website enquiry yet (request R-0023), so a complete form is not sent and says so (decision 0070).
 */
export function GiftingForm() {
  const [f, setF] = useState<Fields>(BLANK);
  const [tried, setTried] = useState(false);
  const [held, setHeld] = useState(false);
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
      setHeld(false);
    };
  const submit = (ev: SyntheticEvent) => {
    ev.preventDefault();
    setTried(true);
    setHeld(Object.keys(validate(f)).length === 0);
  };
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
      noValidate
      style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}
    >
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
        {text('company', 'g-company', 'Company name', { autoComplete: 'organization' })}
        {text('name', 'g-name', 'Your name', { autoComplete: 'name' })}
        {text('email', 'g-email', 'Work email', { inputMode: 'email', autoComplete: 'email' })}
        {text('phone', 'g-phone', 'Phone', { inputMode: 'tel', autoComplete: 'tel' }, true)}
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
            <span style={{ font: '400 15px/1.5 var(--font-body)' }}>
              I agree to Kalakar using these details to reply to this enquiry.
            </span>
            <span
              style={{
                font: '400 12.5px/1.55 var(--font-body)',
                color: 'var(--text-3)',
                textWrap: 'pretty',
              }}
            >
              Placeholder consent notice until our lawyer’s wording: your name, email and phone are
              used only to reply to this enquiry. See the{' '}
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
          Send enquiry
        </button>
        <span style={{ font: '400 13px/1.5 var(--font-body)', color: 'var(--text-3)' }}>
          No commitment. We write back with ideas first.
        </span>
      </div>
      {held && (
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
          Online enquiries are not open yet, so nothing has been sent.
        </div>
      )}
    </form>
  );
}
