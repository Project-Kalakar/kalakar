import type { OpsOutput } from '@kalakar/contracts/ops';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type SubmitEvent,
  type ReactNode,
} from 'react';
import { call, codeOf, problemOf, type Session } from './api.js';
import { feedback, istTime, prefs, setPrefs, short } from './kh.js';
import { Mark, Notice, useWidth } from './parts.js';
import { A, go } from './router.js';

// The shell every page shares (README §2): the top bar with its step-up panel and Display, the left
// rail from 720 px, and the phone's tab bar with More below it.
type Hub = OpsOutput<'hubs'>[number];
type Today = OpsOutput<'today'>;

interface Desk {
  readonly session: Session;
  readonly hub: Hub;
  readonly today: Today | null;
  /** Reads the session and the counts again, after something changed. */
  readonly refresh: () => void;
  /**
   * Does a step that may need step-up: when the server asks for it, the panel opens, and the step is
   * done again once the person has verified (README §6).
   */
  readonly withStepUp: <T>(step: () => Promise<T>, why?: string) => Promise<T>;
}

const DeskContext = createContext<Desk | null>(null);

export function useDesk(): Desk {
  const desk = useContext(DeskContext);
  if (desk === null) throw new Error('The shell is missing');
  return desk;
}

interface NavItem {
  readonly k: string;
  readonly l: string;
  readonly s: string;
  readonly href: string;
  readonly tab: boolean;
}
const NAV: readonly { readonly g: string; readonly items: readonly NavItem[] }[] = [
  {
    g: 'Floor',
    items: [
      { k: 'today', l: 'Today', s: 'Today', href: '/', tab: true },
      { k: 'intake', l: 'Intake scan', s: 'Intake', href: '/intake', tab: true },
      { k: 'qc', l: 'QC', s: 'QC', href: '/qc', tab: true },
      { k: 'pack', l: 'Packing', s: 'Pack', href: '/packing', tab: true },
      { k: 'dispatch', l: 'Dispatch and labels', s: 'Dispatch', href: '/dispatch', tab: true },
    ],
  },
  {
    g: 'Stock',
    items: [
      { k: 'batches', l: 'Batches', s: 'Batches', href: '/batches', tab: false },
      { k: 'bins', l: 'Bins', s: 'Bins', href: '/bins', tab: false },
      { k: 'supplies', l: 'Supplies and stock', s: 'Supplies', href: '/supplies', tab: false },
    ],
  },
  {
    g: 'Follow-up',
    items: [
      { k: 'shipments', l: 'Shipments', s: 'Shipments', href: '/shipments', tab: false },
      { k: 'exceptions', l: 'Exceptions', s: 'Exceptions', href: '/exceptions', tab: false },
      { k: 'returns', l: 'Returns', s: 'Returns', href: '/returns', tab: false },
    ],
  },
];

/** What waits on each page, from Today's counts: the badges of the rail and the tabs. */
function badgesOf(today: Today | null): Readonly<Record<string, { n: number; late: number }>> {
  if (today === null) return {};
  const { waiting, exceptions } = today;
  return {
    intake: { n: waiting.intake, late: 0 },
    qc: { n: waiting.inspect, late: 0 },
    pack: { n: waiting.pack, late: 0 },
    dispatch: { n: waiting.dispatch, late: 0 },
    exceptions: { n: exceptions.open, late: exceptions.overdue },
  };
}

function Display() {
  const [, setTick] = useState(0);
  const [tries, setTries] = useState(0);
  useEffect(() => {
    const changed = () => {
      setTick((n) => n + 1);
    };
    addEventListener('khub:prefs', changed);
    return () => {
      removeEventListener('khub:prefs', changed);
    };
  }, []);
  const p = prefs();
  const groups = [
    ['Colour mode', 'theme', ['light', 'Light'], ['dark', 'Dark']],
    ['Flash after a scan', 'flash', [true, 'On'], [false, 'Off']],
    ['Sound', 'sound', [true, 'On'], [false, 'Off']],
    ['Vibration (phone)', 'vibrate', [true, 'On'], [false, 'Off']],
  ] as const;
  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: '12px',
        fontFamily: 'var(--font-body)',
        color: 'var(--text)',
      }}
    >
      {groups.map(([l, key, a, b]) => (
        <div key={key} style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
          <span
            style={{
              font: '500 10.5px/1 var(--font-code)',
              letterSpacing: '.12em',
              textTransform: 'uppercase',
              color: 'var(--text-3)',
            }}
          >
            {l}
          </span>
          <div
            role="group"
            aria-label={l}
            style={{
              display: 'grid',
              gridTemplateColumns: '1fr 1fr',
              border: '1px solid var(--line-strong)',
            }}
          >
            {[a, b].map(([value, label]) => {
              const on = p[key] === value;
              return (
                <button
                  key={label}
                  type="button"
                  onClick={() => {
                    setPrefs({ [key]: value });
                  }}
                  aria-pressed={on}
                  style={{
                    height: '44px',
                    border: '0',
                    background: on ? 'var(--primary)' : 'transparent',
                    color: on ? 'var(--on-primary)' : 'var(--text)',
                    font: '500 13.5px/1 var(--font-body)',
                  }}
                >
                  {label}
                </button>
              );
            })}
          </div>
        </div>
      ))}
      <button
        type="button"
        onClick={() => {
          feedback(tries % 2 === 1 ? 'bad' : 'ok');
          setTries((n) => n + 1);
        }}
        style={{
          height: '44px',
          border: '1px dashed var(--line-strong)',
          background: 'transparent',
          color: 'var(--text)',
          font: '500 13.5px/1 var(--font-body)',
        }}
      >
        Test the scan feedback
      </button>
    </div>
  );
}

async function signOut(): Promise<void> {
  await call('signOut', null).catch(() => undefined);
  go('/sign-in?notice=signedout', true);
}

interface Asked {
  readonly why: string;
  readonly done: (verified: boolean) => void;
}

function StepUp({ asked, onVerified }: { readonly asked: Asked; readonly onVerified: () => void }) {
  const [code, setCode] = useState('');
  const [error, setError] = useState<{ title: string; code: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    document.body.style.overflow = 'hidden';
    const timer = window.setTimeout(() => input.current?.focus(), 30);
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') asked.done(false);
    };
    addEventListener('keydown', key);
    return () => {
      document.body.style.overflow = '';
      window.clearTimeout(timer);
      removeEventListener('keydown', key);
    };
  }, [asked]);
  const verify = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!/^\d{6}$/.test(code)) {
      setError({ title: 'Enter all 6 digits.', code: 'AUTH.TOTP_FORMAT' });
      return;
    }
    setBusy(true);
    call('stepUp', { code })
      .then(() => {
        onVerified();
        asked.done(true);
      })
      .catch((failure: unknown) => {
        const said = problemOf(failure);
        setError({
          title:
            codeOf(failure) === 'AUTH.WRONG_CODE'
              ? 'That code didn’t match. Codes change every 30 seconds; try the current one.'
              : said.title,
          code: [said.code, short(said.ref)].filter(Boolean).join(' · '),
        });
        setCode('');
      })
      .finally(() => {
        setBusy(false);
      });
  };
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Verify with your authenticator"
      style={{
        position: 'fixed',
        inset: '0',
        zIndex: '300',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '14px',
        background: 'var(--scrim)',
      }}
    >
      <form
        onSubmit={verify}
        style={{
          width: 'min(420px,100%)',
          boxSizing: 'border-box',
          padding: '22px',
          display: 'flex',
          flexDirection: 'column',
          gap: '14px',
          background: 'var(--surface)',
          color: 'var(--text)',
          border: '1px solid var(--line)',
          boxShadow: 'var(--shadow-pop)',
        }}
      >
        <span
          style={{
            font: '500 10.5px/1 var(--font-code)',
            letterSpacing: '.12em',
            textTransform: 'uppercase',
            color: 'var(--trust)',
          }}
        >
          Step-up
        </span>
        <span
          style={{
            font: '500 26px/1.1 var(--font-display)',
            fontVariationSettings: 'var(--display-axes)',
          }}
        >
          Verify with your authenticator
        </span>
        <span
          style={{
            font: '400 14.5px/1.5 var(--font-body)',
            color: 'var(--text-2)',
            textWrap: 'pretty',
          }}
        >
          {asked.why === '' ? '' : `${asked.why}. `}Enter the 6-digit code from your authenticator
          app. It stays verified for 15 minutes.
        </span>
        <input
          ref={input}
          value={code}
          onChange={(event) => {
            setCode(event.currentTarget.value.replace(/\D/g, '').slice(0, 6));
            setError(null);
          }}
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={6}
          placeholder="000000"
          aria-label="Authenticator code"
          aria-invalid={error !== null}
          className="kh-code"
          style={{
            height: 'var(--ctl-xl)',
            boxSizing: 'border-box',
            padding: '0 14px',
            border: `1.5px solid ${error === null ? 'var(--line-strong)' : 'var(--danger)'}`,
            background: 'var(--bg)',
            font: '400 26px/1 var(--font-code)',
            letterSpacing: '.42em',
            color: 'var(--text)',
            outline: 'none',
          }}
        />
        {error !== null && <Notice tone="error" title={error.title} code={error.code} />}
        <div style={{ display: 'flex', gap: '10px' }}>
          <button
            type="submit"
            disabled={busy}
            style={{
              flex: '1',
              height: 'var(--ctl-xl)',
              border: '0',
              background: 'var(--primary)',
              color: 'var(--on-primary)',
              font: '500 15px/1 var(--font-body)',
            }}
          >
            Verify
          </button>
          <button
            type="button"
            onClick={() => {
              asked.done(false);
            }}
            style={{
              height: 'var(--ctl-xl)',
              padding: '0 18px',
              border: '1px solid var(--line-strong)',
              background: 'transparent',
              color: 'var(--text)',
              font: '500 15px/1 var(--font-body)',
            }}
          >
            Cancel
          </button>
        </div>
      </form>
    </div>
  );
}

function TopBar({
  session,
  hub,
  onStepUp,
}: {
  readonly session: Session;
  readonly hub: Hub;
  readonly onStepUp: () => void;
}) {
  const wide = useWidth() >= 720;
  const [display, setDisplay] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => {
      setNow(Date.now());
    }, 20_000);
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setDisplay(false);
    };
    addEventListener('keydown', key);
    return () => {
      window.clearInterval(timer);
      removeEventListener('keydown', key);
    };
  }, []);
  const until = session.elevatedUntil === null ? 0 : Date.parse(session.elevatedUntil);
  const stepped = until > now;
  const label = `Identity verified until ${istTime(until)}`;
  const synthetic = session.isSynthetic;
  return (
    <div
      style={{
        height: 'var(--bar-h)',
        boxSizing: 'border-box',
        display: 'flex',
        alignItems: 'center',
        gap: '12px',
        padding: '0 14px 0 16px',
        background: 'var(--chrome)',
        color: 'var(--on-chrome)',
        borderTop: `3px solid ${synthetic ? 'var(--synthetic)' : 'var(--chrome)'}`,
      }}
    >
      <A
        href="/"
        aria-label="Kalakar hub, today"
        className="kh-brand-link"
        style={{ display: 'flex', alignItems: 'center', gap: '10px', color: 'var(--on-chrome)' }}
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
      </A>
      {wide && (
        <>
          <span style={{ width: '1px', height: '18px', background: 'var(--chrome-line)' }} />
          <span
            style={{
              font: '400 11.5px/1 var(--font-code)',
              letterSpacing: '.06em',
              color: 'var(--on-chrome-2)',
              whiteSpace: 'nowrap',
            }}
          >
            {synthetic ? 'Test' : hub.name}
          </span>
        </>
      )}
      {synthetic && (
        <span
          title="Test account: synthetic data only."
          style={{
            padding: '5px 8px',
            background: 'var(--synthetic)',
            color: 'var(--on-synthetic)',
            font: '600 10.5px/1 var(--font-code)',
            letterSpacing: '.08em',
            textTransform: 'uppercase',
            whiteSpace: 'nowrap',
          }}
        >
          {wide ? 'Synthetic session' : 'Test'}
        </span>
      )}
      <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: '10px' }}>
        {stepped ? (
          <span
            title={label}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '7px',
              font: '400 12.5px/1 var(--font-body)',
              color: 'var(--on-chrome)',
              whiteSpace: 'nowrap',
            }}
          >
            <span
              style={{
                width: '8px',
                height: '8px',
                borderRadius: '50%',
                background: 'var(--peacock-300)',
              }}
            />
            {wide ? label : `until ${istTime(until)}`}
          </span>
        ) : (
          <button
            type="button"
            onClick={onStepUp}
            style={{
              height: '36px',
              padding: '0 12px',
              border: '1px solid var(--chrome-line)',
              background: 'transparent',
              color: 'var(--on-chrome)',
              font: '500 13px/1 var(--font-body)',
              whiteSpace: 'nowrap',
            }}
          >
            {wide ? 'Verify identity' : 'Verify'}
          </button>
        )}
        {wide && (
          <>
            <div style={{ position: 'relative' }}>
              <button
                type="button"
                onClick={() => {
                  setDisplay((open) => !open);
                }}
                aria-expanded={display}
                style={{
                  height: '36px',
                  padding: '0 10px',
                  border: '0',
                  background: display ? '#2E2522' : 'transparent',
                  color: 'var(--on-chrome)',
                  font: '500 13px/1 var(--font-body)',
                }}
              >
                Display
              </button>
              {display && (
                <div
                  style={{
                    position: 'absolute',
                    right: '0',
                    top: '44px',
                    zIndex: '80',
                    width: '270px',
                    padding: '14px',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '12px',
                    background: 'var(--surface)',
                    color: 'var(--text)',
                    border: '1px solid var(--line)',
                    boxShadow: 'var(--shadow-pop)',
                  }}
                >
                  <Display />
                </div>
              )}
            </div>
            <span
              title={session.userRef}
              style={{
                font: '400 12px/1 var(--font-code)',
                color: 'var(--on-chrome-2)',
                whiteSpace: 'nowrap',
              }}
            >
              {short(session.userRef)}
            </span>
            <a
              href="/sign-in"
              onClick={(event) => {
                event.preventDefault();
                void signOut();
              }}
              className="kh-chrome-link"
              style={{
                height: '36px',
                display: 'flex',
                alignItems: 'center',
                padding: '0 4px',
                font: '500 13px/1 var(--font-body)',
                color: 'var(--on-chrome)',
              }}
            >
              Sign out
            </a>
          </>
        )}
      </div>
    </div>
  );
}

function Badge({
  n,
  late,
  phone = false,
}: {
  readonly n: number;
  readonly late: number;
  readonly phone?: boolean;
}) {
  if (n === 0) return null;
  const bad = late > 0;
  return (
    <span
      style={{
        ...(phone
          ? { padding: '3px 7px', font: '500 12px/1.2 var(--font-code)' }
          : {
              minWidth: '22px',
              padding: '3px 6px',
              boxSizing: 'border-box',
              textAlign: 'center',
              font: '500 11.5px/1.2 var(--font-code)',
            }),
        background: bad ? 'var(--st-bad-bg)' : 'var(--st-wait-bg)',
        color: bad ? 'var(--st-bad-fg)' : 'var(--st-wait-fg)',
      }}
    >
      {bad ? `${String(n)} · ${String(late)} late` : String(n)}
    </span>
  );
}

const visible = (item: NavItem, session: Session) =>
  item.k !== 'returns' || session.permissions.includes('hub.intake');

function Nav({ active, today }: { readonly active: string; readonly today: Today | null }) {
  const { session } = useDesk();
  const badges = badgesOf(today);
  return (
    <nav
      aria-label="Hub sections"
      style={{
        width: 'var(--nav-w)',
        height: 'calc(100vh - var(--bar-h))',
        boxSizing: 'border-box',
        overflowY: 'auto',
        display: 'flex',
        flexDirection: 'column',
        gap: '14px',
        padding: '14px 8px',
        background: 'var(--surface)',
        borderRight: '1px solid var(--line)',
        fontFamily: 'var(--font-body)',
      }}
    >
      {NAV.map((g) => (
        <div key={g.g} style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
          <span
            style={{
              padding: '0 10px 6px',
              font: '500 10.5px/1 var(--font-code)',
              letterSpacing: '.12em',
              textTransform: 'uppercase',
              color: 'var(--text-3)',
            }}
          >
            {g.g}
          </span>
          {g.items
            .filter((i) => visible(i, session))
            .map((i) => {
              const on = i.k === active;
              const badge = badges[i.k];
              return (
                <A
                  key={i.k}
                  href={i.href}
                  aria-current={on ? 'page' : 'false'}
                  className="kh-nav-item"
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '10px',
                    minHeight: 'var(--nav-item-h)',
                    padding: '0 10px',
                    background: on ? 'var(--sunken)' : 'transparent',
                    color: 'var(--text)',
                    font: `${on ? '600' : '400'} 14.5px/1.2 var(--font-body)`,
                  }}
                >
                  <span
                    style={{
                      width: '6px',
                      height: '6px',
                      flex: 'none',
                      background: on ? 'var(--brand)' : 'transparent',
                    }}
                  />
                  <span style={{ flex: '1', minWidth: '0' }}>{i.l}</span>
                  {badge !== undefined && <Badge n={badge.n} late={badge.late} />}
                </A>
              );
            })}
        </div>
      ))}
      <div
        style={{
          marginTop: 'auto',
          padding: '10px 10px 0',
          borderTop: '1px solid var(--line)',
          font: '400 11px/1.5 var(--font-code)',
          color: 'var(--text-3)',
        }}
      >
        Times in IST · web-ops
      </div>
    </nav>
  );
}

function Tabs({
  active,
  today,
  session,
}: {
  readonly active: string;
  readonly today: Today | null;
  readonly session: Session;
}) {
  const [more, setMore] = useState(false);
  const badges = badgesOf(today);
  useEffect(() => {
    document.body.style.overflow = more ? 'hidden' : '';
    return () => {
      document.body.style.overflow = '';
    };
  }, [more]);
  const all = NAV.flatMap((g) => g.items).filter((i) => visible(i, session));
  const rest = all.filter((i) => !i.tab);
  const moreOn = rest.some((i) => i.k === active);
  const late = rest.reduce((sum, i) => sum + (badges[i.k]?.late ?? 0), 0);
  const tab = (on: boolean) => ({
    position: 'relative' as const,
    display: 'flex',
    flexDirection: 'column' as const,
    alignItems: 'center',
    justifyContent: 'center',
    gap: '5px',
    minHeight: '44px',
    color: on ? 'var(--text)' : 'var(--text-2)',
    boxShadow: `inset 0 3px 0 ${on ? 'var(--brand)' : 'transparent'}`,
  });
  const count = (n: string, bad: boolean, shown: boolean) => (
    <span
      style={{
        minWidth: '20px',
        height: '18px',
        padding: '0 5px',
        boxSizing: 'border-box',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: shown ? (bad ? 'var(--st-bad-bg)' : 'var(--st-wait-bg)') : 'transparent',
        color: bad ? 'var(--st-bad-fg)' : 'var(--st-wait-fg)',
        font: '500 11px/1 var(--font-code)',
      }}
    >
      {n}
    </span>
  );
  return (
    <>
      <div style={{ height: 'calc(var(--tab-h) + env(safe-area-inset-bottom))' }} />
      <nav
        aria-label="Hub sections"
        style={{
          position: 'fixed',
          left: '0',
          right: '0',
          bottom: '0',
          zIndex: '70',
          display: 'grid',
          gridTemplateColumns: 'repeat(6,minmax(0,1fr))',
          height: 'calc(var(--tab-h) + env(safe-area-inset-bottom))',
          paddingBottom: 'env(safe-area-inset-bottom)',
          boxSizing: 'border-box',
          background: 'var(--surface)',
          borderTop: '1px solid var(--line-strong)',
          fontFamily: 'var(--font-body)',
        }}
      >
        {all
          .filter((i) => i.tab)
          .map((i) => {
            const on = i.k === active;
            const badge = badges[i.k];
            const n = badge === undefined || badge.n === 0 ? '' : String(badge.n);
            return (
              <A key={i.k} href={i.href} aria-current={on ? 'page' : 'false'} style={tab(on)}>
                {count(n, (badge?.late ?? 0) > 0, n !== '')}
                <span style={{ font: `${on ? '600' : '400'} 12.5px/1 var(--font-body)` }}>
                  {i.s}
                </span>
              </A>
            );
          })}
        <a
          href="#more"
          onClick={(event) => {
            event.preventDefault();
            setMore(true);
          }}
          aria-current={moreOn ? 'page' : 'false'}
          style={tab(moreOn)}
        >
          {count(late > 0 ? String(late) : '', true, late > 0)}
          <span style={{ font: `${moreOn ? '600' : '400'} 12.5px/1 var(--font-body)` }}>More</span>
        </a>
      </nav>
      {more && (
        <div
          onClick={() => {
            setMore(false);
          }}
          style={{
            position: 'fixed',
            inset: '0',
            zIndex: '150',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'flex-end',
            background: 'var(--scrim)',
          }}
        >
          <div
            onClick={(event) => {
              event.stopPropagation();
            }}
            role="dialog"
            aria-label="More"
            style={{
              maxHeight: '86vh',
              overflowY: 'auto',
              display: 'flex',
              flexDirection: 'column',
              gap: '14px',
              padding: '16px 16px calc(16px + env(safe-area-inset-bottom))',
              background: 'var(--surface)',
              boxShadow: 'var(--shadow-pop)',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ font: '600 16px/1 var(--font-body)' }}>More</span>
              <button
                type="button"
                onClick={() => {
                  setMore(false);
                }}
                style={{
                  height: '44px',
                  padding: '0 6px',
                  border: '0',
                  background: 'none',
                  font: '500 14px/1 var(--font-body)',
                  color: 'var(--text)',
                }}
              >
                Close
              </button>
            </div>
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                borderTop: '1px solid var(--line)',
              }}
            >
              {rest.map((r) => {
                const badge = badges[r.k];
                return (
                  <A
                    key={r.k}
                    href={r.href}
                    onClick={() => {
                      setMore(false);
                    }}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: '12px',
                      minHeight: '52px',
                      borderBottom: '1px solid var(--line)',
                      font: `${r.k === active ? '600' : '400'} 16px/1.2 var(--font-body)`,
                      color: 'var(--text)',
                    }}
                  >
                    {r.l}
                    {badge !== undefined && <Badge n={badge.n} late={badge.late} phone />}
                  </A>
                );
              })}
            </div>
            <Display />
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: '12px',
                paddingTop: '6px',
                borderTop: '1px solid var(--line)',
              }}
            >
              <span style={{ font: '400 12px/1.3 var(--font-code)', color: 'var(--text-3)' }}>
                {short(session.userRef)}
              </span>
              <a
                href="/sign-in"
                onClick={(event) => {
                  event.preventDefault();
                  void signOut();
                }}
                style={{
                  minHeight: '44px',
                  display: 'flex',
                  alignItems: 'center',
                  font: '500 14px/1 var(--font-body)',
                  color: 'var(--text)',
                }}
              >
                Sign out
              </a>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

/** The signed-in console: the shell around a page, and what every page may ask of it. */
export function Shell({
  session: given,
  hub,
  active,
  children,
}: {
  readonly session: Session;
  readonly hub: Hub;
  readonly active: string;
  readonly children: ReactNode;
}) {
  const wide = useWidth() >= 720;
  const [session, setSession] = useState(given);
  const [today, setToday] = useState<Today | null>(null);
  const [asked, setAsked] = useState<Asked | null>(null);
  const [revision, setRevision] = useState(0);
  const refresh = useCallback(() => {
    setRevision((n) => n + 1);
  }, []);
  useEffect(() => {
    let live = true;
    const read = () => {
      void call('today', { hub: hub.hub })
        .then((counts) => {
          if (live) setToday(counts);
        })
        .catch(() => undefined);
      void call('session', null)
        .then((now) => {
          if (live) setSession(now);
        })
        .catch(() => undefined);
    };
    read();
    const timer = window.setInterval(read, 60_000);
    return () => {
      live = false;
      window.clearInterval(timer);
    };
  }, [hub.hub, revision]);
  const ask = useCallback(
    (why: string) =>
      new Promise<boolean>((resolve) => {
        setAsked({
          why,
          done: (verified) => {
            setAsked(null);
            resolve(verified);
          },
        });
      }),
    [],
  );
  const withStepUp = useCallback(
    async <T,>(step: () => Promise<T>, why = ''): Promise<T> => {
      try {
        return await step();
      } catch (error) {
        if (codeOf(error) !== 'ACCESS.STEP_UP_REQUIRED') throw error;
        if (!(await ask(why))) throw error;
        return step();
      }
    },
    [ask],
  );
  const desk: Desk = { session, hub, today, refresh, withStepUp };
  return (
    <DeskContext.Provider value={desk}>
      <div style={{ position: 'relative', fontFamily: 'var(--font-body)' }}>
        <div style={{ position: 'sticky', top: '0', zIndex: '60' }}>
          <TopBar
            session={session}
            hub={hub}
            onStepUp={() => {
              void ask('');
            }}
          />
        </div>
        <div style={{ display: 'flex', alignItems: 'flex-start' }}>
          {wide && (
            <div style={{ position: 'sticky', top: 'var(--bar-h)', flex: 'none', zIndex: '10' }}>
              <Nav active={active} today={today} />
            </div>
          )}
          <div style={{ flex: '1', minWidth: '0' }}>{children}</div>
        </div>
        {!wide && <Tabs active={active} today={today} session={session} />}
        {asked !== null && <StepUp asked={asked} onVerified={refresh} />}
      </div>
    </DeskContext.Provider>
  );
}
