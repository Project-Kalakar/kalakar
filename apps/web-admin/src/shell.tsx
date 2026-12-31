import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import type { Session } from './api.js';

const narrow = window.matchMedia('(max-width: 959px)');
function subscribe(listener: () => void) {
  narrow.addEventListener('change', listener);
  return () => {
    narrow.removeEventListener('change', listener);
  };
}

const choices = {
  theme: ['light', 'dark'],
  density: ['comfortable', 'compact'],
} as const;
type Setting = keyof typeof choices;
const settings = ['theme', 'density'] as const;

// Persist only explicit display choices. No account identifiers or session data.
export function restoreDisplay() {
  for (const key of settings) {
    let value: string | null = null;
    try {
      value = localStorage.getItem('kalakar.admin.' + key);
    } catch {
      // Storage may be unavailable on a field device.
    }
    document.documentElement.dataset[key] = value === choices[key][1] ? value : choices[key][0];
  }
}

function Display() {
  const [picked, setPicked] = useState(() => ({
    theme: document.documentElement.dataset['theme'],
    density: document.documentElement.dataset['density'],
  }));
  function choose(key: Setting, value: string) {
    document.documentElement.dataset[key] = value;
    setPicked({ ...picked, [key]: value });
    try {
      localStorage.setItem('kalakar.admin.' + key, value);
    } catch {
      // The current page still uses this setting.
    }
  }
  return (
    <div className="preferences">
      {settings.map((key) => (
        <div key={key}>
          <span className="kicker">{key}</span>
          <div role="group" aria-label={key}>
            {choices[key].map((option) => (
              <button
                type="button"
                key={option}
                aria-pressed={option === picked[key]}
                onClick={() => {
                  choose(key, option);
                }}
              >
                {option.charAt(0).toUpperCase() + option.slice(1)}
              </button>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

function DisplayMenu() {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    function outside(event: PointerEvent) {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(false);
    }
    document.addEventListener('pointerdown', outside);
    return () => {
      document.removeEventListener('pointerdown', outside);
    };
  }, [open]);
  return (
    <div
      className="display-menu"
      ref={root}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && open) {
          setOpen(false);
          root.current?.querySelector('button')?.focus();
        }
      }}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false);
      }}
    >
      <button
        type="button"
        aria-expanded={open}
        onClick={() => {
          setOpen(!open);
        }}
      >
        Display
      </button>
      {open && <Display />}
    </div>
  );
}

export function Wordmark({ label = 'Admin' }: { readonly label?: string }) {
  return (
    <span className="wordmark">
      <svg aria-hidden="true" viewBox="0 0 120 120" width="24" height="24">
        <g transform="translate(-10.5 2.5)">
          <path
            d="M42 18L42 100C42 82 50 62 66 58C80 55 84 68 72 73C64 76 54 73 52 71C62 77 72 98 88 100C96 101 102 98 106 94"
            fill="none"
            stroke="currentColor"
            strokeWidth="12"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </g>
      </svg>
      {label}
    </span>
  );
}

interface ModalProps {
  readonly label: string;
  readonly className: string;
  readonly children: ReactNode;
  readonly onClose: () => void;
  readonly busy?: boolean;
}

export function Modal({ label, onClose, className, children, busy }: ModalProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => {
      element?.close();
    };
  }, []);
  return (
    <dialog
      aria-label={label}
      className={className}
      ref={dialog}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) onClose();
      }}
    >
      {children}
    </dialog>
  );
}

const groups = [
  ['Workspace', ['home', 'approvals', 'messages']],
  ['Makers and pieces', ['artisans', 'pieces', 'media', 'provenance', 'gi', 'hub']],
  ['Shop', ['catalogue', 'pricing', 'orders', 'returns']],
  ['Money', ['payouts', 'invoices']],
  ['People and safety', ['staff', 'rights', 'audit']],
  ['System', ['monitoring', 'delivery', 'switches']],
] as const;

interface ShellProps {
  readonly children: ReactNode;
  readonly sections: readonly { readonly key: string; readonly label: string }[];
  readonly active: string;
  readonly session: Session;
  readonly elevated: string | null;
  readonly onOpen: (key: string) => void;
  readonly onVerify: () => void;
  readonly onSignOut: () => void;
  readonly signingOut: boolean;
}

export function Shell({
  children,
  sections,
  active,
  session,
  elevated,
  onOpen,
  onVerify,
  onSignOut,
  signingOut,
}: ShellProps) {
  const phone = useSyncExternalStore(subscribe, () => narrow.matches);
  const [drawer, setDrawer] = useState(false);
  const main = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!phone) setDrawer(false);
  }, [phone]);
  function open(key: string) {
    setDrawer(false);
    onOpen(key);
    window.scrollTo(0, 0);
    requestAnimationFrame(() => {
      main.current?.focus({ preventScroll: true });
    });
  }
  const nav = (
    <nav aria-label="Admin sections">
      {groups.map(([label, keys]) => {
        const items = keys.flatMap((key) => sections.filter((section) => section.key === key));
        return items.length === 0 ? null : (
          <div key={label}>
            <span className="kicker">{label}</span>
            {items.map((item) => (
              <button
                type="button"
                key={item.key}
                aria-current={item.key === active ? 'page' : undefined}
                onClick={() => {
                  open(item.key);
                }}
              >
                {item.label}
              </button>
            ))}
          </div>
        );
      })}
      <small>Times in IST</small>
    </nav>
  );
  const signOut = (
    <button
      type="button"
      onClick={() => {
        setDrawer(false);
        onSignOut();
      }}
      disabled={signingOut}
    >
      Sign out
    </button>
  );
  const account = (
    <span className="account" title={session.userRef}>
      {session.userRef.slice(0, session.userRef.indexOf('_') + 6)}…{session.userRef.slice(-4)}
    </span>
  );
  const badge = session.isSynthetic && <span className="sample-badge">Synthetic session</span>;
  const time =
    elevated === null
      ? null
      : new Date(elevated).toLocaleTimeString('en-GB', {
          timeZone: 'Asia/Kolkata',
          hour: '2-digit',
          minute: '2-digit',
        });
  return (
    <div className="console">
      <header className="console-header">
        <div className="topbar" data-sample={session.isSynthetic}>
          {phone && (
            <button
              type="button"
              aria-haspopup="dialog"
              onClick={() => {
                setDrawer(true);
              }}
            >
              Menu
            </button>
          )}
          <button
            type="button"
            aria-label="Kalakar admin, home"
            onClick={() => {
              open('home');
            }}
          >
            <Wordmark />
          </button>
          {!phone && session.isSynthetic && (
            <>
              <span className="environment">Test</span>
              {badge}
            </>
          )}
          <div className="account-actions">
            {time === null ? (
              <button type="button" className="verify" onClick={onVerify}>
                {phone ? 'Verify' : 'Verify identity'}
              </button>
            ) : (
              <span className="verified">
                {phone ? 'Until ' : 'Identity verified until '}
                {time}
              </span>
            )}
            {!phone && (
              <>
                <DisplayMenu />
                {account}
                {signOut}
              </>
            )}
          </div>
        </div>
        {phone && badge}
      </header>
      <div className="console-body">
        {phone
          ? drawer && (
              <Modal
                label="Menu"
                className="drawer"
                onClose={() => {
                  setDrawer(false);
                }}
              >
                <div className="drawer-head">
                  {account}
                  <button
                    type="button"
                    onClick={() => {
                      setDrawer(false);
                    }}
                  >
                    Close
                  </button>
                </div>
                {nav}
                <Display />
                {signOut}
              </Modal>
            )
          : nav}
        <main ref={main} tabIndex={-1}>
          {children}
        </main>
      </div>
    </div>
  );
}
