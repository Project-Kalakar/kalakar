import {
  Fragment,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type SubmitEvent,
  type ReactNode,
} from 'react';
import { bgOf, fgOf, short, toneOf, type Tone } from './kh.js';
import { A } from './router.js';

// The design's shared pieces (README §1): Kalakar Mark, Notice, Scan Bar, Scan Result, Data Table.
// Each value is the design's own.

/** The width of the window, for the design's own breakpoints (720 px and the tables' own). */
export function useWidth(): number {
  const [width, setWidth] = useState(() => window.innerWidth);
  useEffect(() => {
    const resized = () => {
      setWidth(window.innerWidth);
    };
    addEventListener('resize', resized);
    return () => {
      removeEventListener('resize', resized);
    };
  }, []);
  return width;
}

/** Kalakar Mark, small (the thread), as brand/logo draws it. */
export function Mark({ ink, style }: { readonly ink: string; readonly style?: CSSProperties }) {
  return (
    <svg viewBox="0 0 120 120" aria-hidden="true" style={style}>
      <g transform="translate(-10.5 2.5)">
        <path
          d="M42 18L42 100C42 82 50 62 66 58C80 55 84 68 72 73C64 76 54 73 52 71C62 77 72 98 88 100C96 101 102 98 106 94"
          fill="none"
          stroke={ink}
          strokeWidth="12"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </g>
    </svg>
  );
}

export type NoticeTone = 'error' | 'success' | 'approved' | 'waiting' | 'info' | 'synthetic';
const NOTICE: Readonly<Record<NoticeTone, readonly [Tone, string]>> = {
  error: ['bad', '!'],
  success: ['ok', '✓'],
  approved: ['ok', '✓'],
  waiting: ['wait', '…'],
  info: ['info', 'i'],
  synthetic: ['wait', 'T'],
};

export function Notice({
  tone = 'info',
  title,
  line,
  code,
  refNo,
  action,
  onAction,
  action2,
  onAction2,
}: {
  readonly tone?: NoticeTone;
  readonly title: ReactNode;
  readonly line?: ReactNode;
  readonly code?: string;
  readonly refNo?: string;
  readonly action?: string;
  readonly onAction?: () => void;
  readonly action2?: string;
  readonly onAction2?: () => void;
}) {
  const [k, glyph] = NOTICE[tone];
  const codeLine = [code, refNo].filter(Boolean).join(' · ');
  return (
    <div
      role={tone === 'error' ? 'alert' : 'status'}
      style={{
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'flex-start',
        gap: '10px 14px',
        padding: '12px 14px',
        background: bgOf(k),
        color: 'var(--text)',
        fontFamily: 'var(--font-body)',
      }}
    >
      <span
        style={{
          flex: 'none',
          width: '20px',
          height: '20px',
          marginTop: '1px',
          boxSizing: 'border-box',
          borderRadius: '50%',
          border: `1.5px solid ${fgOf(k)}`,
          color: fgOf(k),
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          font: '600 11.5px/1 var(--font-body)',
        }}
      >
        {glyph}
      </span>
      <div
        style={{
          flex: '1 1 260px',
          minWidth: '0',
          display: 'flex',
          flexDirection: 'column',
          gap: '4px',
        }}
      >
        <span style={{ font: '500 14px/1.4 var(--font-body)', color: fgOf(k), textWrap: 'pretty' }}>
          {title}
        </span>
        {line !== undefined && line !== '' && (
          <span
            style={{
              font: '400 13.5px/1.5 var(--font-body)',
              color: 'var(--text-2)',
              textWrap: 'pretty',
            }}
          >
            {line}
          </span>
        )}
        {codeLine !== '' && (
          <span
            style={{
              font: '400 var(--fs-id)/1.5 var(--font-code)',
              color: 'var(--text-2)',
              wordBreak: 'break-all',
            }}
          >
            {codeLine}
          </span>
        )}
      </div>
      {action !== undefined && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', alignSelf: 'center' }}>
          <button
            type="button"
            onClick={onAction}
            className="kh-primary"
            style={{
              height: 'calc(var(--ctl-h) - 4px)',
              padding: '0 14px',
              border: '0',
              background: 'var(--primary)',
              color: 'var(--on-primary)',
              font: '500 13px/1 var(--font-body)',
              whiteSpace: 'nowrap',
            }}
          >
            {action}
          </button>
          {action2 !== undefined && (
            <button
              type="button"
              onClick={onAction2}
              style={{
                height: 'calc(var(--ctl-h) - 4px)',
                padding: '0 14px',
                border: '1px solid var(--line-strong)',
                background: 'transparent',
                color: 'var(--text)',
                font: '500 13px/1 var(--font-body)',
                whiteSpace: 'nowrap',
              }}
            >
              {action2}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

/** A status as a chip, in its one tone (README §3). */
export function Chip({ value, tone }: { readonly value: string; readonly tone?: Tone }) {
  const k = tone ?? toneOf(value);
  return (
    <span
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: '6px',
        padding: '3px 7px',
        background: bgOf(k),
        color: fgOf(k),
        font: '500 12px/1.2 var(--font-body)',
        whiteSpace: 'nowrap',
      }}
    >
      <span
        style={{ width: '6px', height: '6px', borderRadius: '50%', background: 'currentColor' }}
      />
      {value}
    </span>
  );
}

export interface Fact {
  readonly k: string;
  readonly v: string;
}

export function ScanResult({
  tone,
  kicker,
  title,
  line,
  facts = [],
  code,
  refNo,
  primary,
  onPrimary,
  secondary,
  onSecondary,
}: {
  readonly tone: 'ok' | 'bad' | 'wait';
  readonly kicker: string;
  readonly title: string;
  readonly line?: string;
  readonly facts?: readonly Fact[];
  readonly code?: string;
  readonly refNo?: string;
  readonly primary?: string;
  readonly onPrimary?: () => void;
  readonly secondary?: string;
  readonly onSecondary?: () => void;
}) {
  const glyph = tone === 'ok' ? '✓' : tone === 'bad' ? '✕' : '!';
  const codeLine = [code, refNo].filter(Boolean).join(' · ');
  return (
    <section
      role="status"
      aria-live="polite"
      style={{
        display: 'flex',
        flexDirection: 'column',
        background: 'var(--surface)',
        border: `2px solid ${fgOf(tone)}`,
        fontFamily: 'var(--font-body)',
        color: 'var(--text)',
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: '14px',
          padding: '14px 16px',
          background: bgOf(tone),
        }}
      >
        <span
          style={{
            flex: 'none',
            width: '44px',
            height: '44px',
            borderRadius: '50%',
            background: fgOf(tone),
            color: 'var(--surface)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            font: '600 22px/1 var(--font-body)',
          }}
        >
          {glyph}
        </span>
        <div
          style={{
            flex: '1',
            minWidth: '0',
            display: 'flex',
            flexDirection: 'column',
            gap: '4px',
          }}
        >
          <span
            style={{
              font: '500 11px/1.2 var(--font-code)',
              letterSpacing: '.1em',
              textTransform: 'uppercase',
              color: fgOf(tone),
            }}
          >
            {kicker}
          </span>
          <span
            style={{
              font: '600 clamp(19px,4.6vw,24px)/1.2 var(--font-body)',
              color: 'var(--text)',
              textWrap: 'pretty',
            }}
          >
            {title}
          </span>
        </div>
      </div>
      <div
        style={{ display: 'flex', flexDirection: 'column', gap: '12px', padding: '14px 16px 16px' }}
      >
        {line !== undefined && line !== '' && (
          <span
            style={{
              font: '400 15px/1.5 var(--font-body)',
              color: 'var(--text-2)',
              textWrap: 'pretty',
            }}
          >
            {line}
          </span>
        )}
        {facts.length > 0 && (
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit,minmax(140px,1fr))',
              gap: '10px 16px',
            }}
          >
            {facts.map((f) => (
              <div
                key={f.k}
                style={{ display: 'flex', flexDirection: 'column', gap: '3px', minWidth: '0' }}
              >
                <span
                  style={{
                    font: '500 10.5px/1.2 var(--font-code)',
                    letterSpacing: '.08em',
                    textTransform: 'uppercase',
                    color: 'var(--text-3)',
                  }}
                >
                  {f.k}
                </span>
                <span
                  style={{
                    font: '500 15px/1.35 var(--font-code)',
                    color: 'var(--text)',
                    wordBreak: 'break-word',
                  }}
                >
                  {f.v}
                </span>
              </div>
            ))}
          </div>
        )}
        {codeLine !== '' && (
          <span
            style={{
              font: '400 12.5px/1.4 var(--font-code)',
              color: 'var(--text-2)',
              wordBreak: 'break-all',
            }}
          >
            {codeLine}
          </span>
        )}
        {primary !== undefined && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
            <button
              type="button"
              onClick={onPrimary}
              style={{
                flex: '1 1 180px',
                height: 'var(--ctl-xl)',
                border: '0',
                background: 'var(--primary)',
                color: 'var(--on-primary)',
                font: '500 15.5px/1 var(--font-body)',
              }}
            >
              {primary}
            </button>
            {secondary !== undefined && (
              <button
                type="button"
                onClick={onSecondary}
                style={{
                  flex: '1 1 140px',
                  height: 'var(--ctl-xl)',
                  border: '1.5px solid var(--line-strong)',
                  background: 'transparent',
                  color: 'var(--text)',
                  font: '500 15px/1 var(--font-body)',
                }}
              >
                {secondary}
              </button>
            )}
          </div>
        )}
      </div>
    </section>
  );
}

interface Detector {
  detect: (source: HTMLVideoElement) => Promise<readonly { readonly rawValue: string }[]>;
}
type DetectorClass = new (options: { formats: string[] }) => Detector;

/**
 * The camera fallback (README §4): the browser's own QR reader where it has one. Where it has none,
 * or the camera is refused, the person types the ID instead.
 */
function Camera({
  onCode,
  onClose,
}: {
  readonly onCode: (code: string) => void;
  readonly onClose: () => void;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const [trouble, setTrouble] = useState<string | null>(null);
  const found = useRef(onCode);
  found.current = onCode;
  useEffect(() => {
    const Reader = (window as unknown as { BarcodeDetector?: DetectorClass }).BarcodeDetector;
    if (Reader === undefined || !('mediaDevices' in navigator)) {
      setTrouble('This browser cannot read a QR tag from the camera. Type the ID instead.');
      return;
    }
    let stream: MediaStream | null = null;
    let timer: number | undefined;
    let stopped = false;
    const reader = new Reader({ formats: ['qr_code'] });
    void navigator.mediaDevices
      .getUserMedia({ video: { facingMode: 'environment' }, audio: false })
      .then(async (given) => {
        stream = given;
        const element = video.current;
        if (element === null || stopped) return;
        element.srcObject = given;
        await element.play();
        const look = async () => {
          if (stopped) return;
          const [first] = await reader.detect(element).catch(() => []);
          if (first !== undefined) {
            // A tag's QR code points at its certificate: the last part of the address is the code.
            found.current(first.rawValue.split('/').filter(Boolean).at(-1) ?? first.rawValue);
            return;
          }
          timer = window.setTimeout(() => void look(), 250);
        };
        void look();
      })
      .catch(() => {
        setTrouble('The camera could not be opened. Type the ID instead.');
      });
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      for (const track of stream?.getTracks() ?? []) track.stop();
    };
  }, []);
  return (
    <div
      role="dialog"
      aria-label="Camera scan"
      style={{
        position: 'fixed',
        inset: '0',
        zIndex: '250',
        display: 'flex',
        flexDirection: 'column',
        background: '#0F0B0A',
        color: '#F2ECE3',
      }}
    >
      <div
        style={{
          height: '56px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '0 14px',
          font: '500 14px/1 var(--font-body)',
        }}
      >
        <span>Camera</span>
        <button
          type="button"
          onClick={onClose}
          style={{
            height: '44px',
            padding: '0 8px',
            border: '0',
            background: 'none',
            color: '#F2ECE3',
            font: '500 14px/1 var(--font-body)',
          }}
        >
          Close
        </button>
      </div>
      <div
        style={{
          position: 'relative',
          flex: '1',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          background: 'linear-gradient(160deg,#2B2421,#120E0D)',
          overflow: 'hidden',
        }}
      >
        <video
          ref={video}
          muted
          playsInline
          style={{
            position: 'absolute',
            inset: '0',
            width: '100%',
            height: '100%',
            objectFit: 'cover',
          }}
        />
        <div style={{ position: 'relative', width: 'min(64vw,300px)', aspectRatio: '1' }}>
          <span
            style={{
              position: 'absolute',
              inset: '0',
              border: '3px solid rgba(242,236,227,.85)',
              clipPath:
                'polygon(0 0,22% 0,22% 3px,3px 3px,3px 22%,0 22%,0 78%,3px 78%,3px calc(100% - 3px),22% calc(100% - 3px),22% 100%,78% 100%,78% calc(100% - 3px),calc(100% - 3px) calc(100% - 3px),calc(100% - 3px) 78%,100% 78%,100% 22%,calc(100% - 3px) 22%,calc(100% - 3px) 3px,78% 3px,78% 0,100% 0,100% 100%,0 100%)',
            }}
          />
          <span
            style={{
              position: 'absolute',
              left: '8%',
              right: '8%',
              top: '50%',
              height: '2px',
              background: 'var(--flash-ok)',
            }}
          />
        </div>
      </div>
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          gap: '10px',
          padding: '16px 16px calc(18px + env(safe-area-inset-bottom))',
        }}
      >
        <span
          style={{ textAlign: 'center', font: '400 14px/1.5 var(--font-body)', color: '#D8CEC1' }}
        >
          {trouble ?? 'Point the camera at the QR tag. It scans by itself.'}
        </span>
        <button
          type="button"
          onClick={onClose}
          style={{
            height: '48px',
            border: '1px solid #4A3E38',
            background: 'transparent',
            color: '#F2ECE3',
            font: '500 14px/1 var(--font-body)',
          }}
        >
          Type the ID instead
        </button>
      </div>
    </div>
  );
}

/**
 * Scan Bar (README §4): focused on load and taking focus back after a tap elsewhere, unless another
 * field is in use. A handheld scanner types the code and sends Enter.
 */
export function ScanBar({
  label = 'Scan a tag or type the piece ID',
  placeholder,
  onScan,
  autofocus = true,
}: {
  readonly label?: string;
  readonly placeholder?: string;
  readonly onScan: (code: string) => void;
  readonly autofocus?: boolean;
}) {
  const [value, setValue] = useState('');
  const [focused, setFocused] = useState(false);
  const [camera, setCamera] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const back = useRef<number | undefined>(undefined);
  const width = useWidth();
  useEffect(() => {
    if (!autofocus) return;
    const timer = window.setTimeout(() => input.current?.focus({ preventScroll: true }), 60);
    return () => {
      window.clearTimeout(timer);
      window.clearTimeout(back.current);
    };
  }, [autofocus]);
  const fire = (raw: string) => {
    const typed = raw.trim();
    if (typed === '') return;
    onScan(typed);
    setValue('');
  };
  const submit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    fire(value);
  };
  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: '8px',
        fontFamily: 'var(--font-body)',
      }}
    >
      <form onSubmit={submit} style={{ display: 'flex', gap: '8px' }}>
        <label
          style={{
            flex: '1',
            minWidth: '0',
            position: 'relative',
            display: 'flex',
            alignItems: 'center',
            height: 'var(--ctl-xl)',
            boxSizing: 'border-box',
            border: `2px solid ${focused ? 'var(--trust)' : 'var(--line-strong)'}`,
            background: 'var(--surface)',
          }}
        >
          <span
            style={{
              position: 'absolute',
              left: '14px',
              top: '-9px',
              padding: '0 6px',
              background: 'var(--surface)',
              font: '500 10.5px/18px var(--font-code)',
              letterSpacing: '.1em',
              textTransform: 'uppercase',
              color: focused ? 'var(--trust)' : 'var(--text-3)',
            }}
          >
            {label}
          </span>
          <input
            ref={input}
            value={value}
            onChange={(event) => {
              setValue(event.currentTarget.value);
            }}
            onFocus={() => {
              setFocused(true);
            }}
            onBlur={() => {
              setFocused(false);
              window.clearTimeout(back.current);
              back.current = window.setTimeout(() => {
                const active = document.activeElement;
                if ((active === null || active === document.body) && !camera) {
                  input.current?.focus({ preventScroll: true });
                }
              }, 180);
            }}
            placeholder={placeholder ?? (width < 520 ? 'Scan or type' : 'Waiting for the scanner…')}
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            enterKeyHint="go"
            aria-label={label}
            style={{
              flex: '1',
              minWidth: '0',
              height: '100%',
              boxSizing: 'border-box',
              padding: '0 14px',
              border: '0',
              background: 'transparent',
              font: '500 19px/1 var(--font-code)',
              letterSpacing: '.08em',
              textTransform: 'uppercase',
              color: 'var(--text)',
              outline: 'none',
            }}
          />
          <span
            style={{
              flex: 'none',
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              paddingRight: '12px',
              font: '500 11.5px/1 var(--font-code)',
              color: focused ? 'var(--st-ok-fg)' : 'var(--text-3)',
              whiteSpace: 'nowrap',
            }}
          >
            <span
              style={{
                width: '8px',
                height: '8px',
                borderRadius: '50%',
                background: 'currentColor',
              }}
            />
            {focused ? 'Ready' : 'Tap to scan'}
          </span>
        </label>
        <button
          type="button"
          onClick={() => {
            setCamera(true);
          }}
          aria-label="Scan with the camera"
          style={{
            flex: 'none',
            width: 'var(--ctl-xl)',
            height: 'var(--ctl-xl)',
            border: '2px solid var(--line-strong)',
            background: 'var(--surface)',
            color: 'var(--text)',
            font: '500 12px/1.1 var(--font-body)',
            padding: '0',
          }}
        >
          Camera
        </button>
      </form>
      {camera && (
        <Camera
          onCode={(code) => {
            setCamera(false);
            fire(code);
          }}
          onClose={() => {
            setCamera(false);
            window.setTimeout(() => input.current?.focus(), 50);
          }}
        />
      )}
    </div>
  );
}

export type Cell =
  | string
  | null
  | {
      readonly t?: 'text' | 'mono' | 'id' | 'link' | 'chip' | 'chips' | 'acts';
      readonly v?: string;
      readonly strong?: boolean;
      readonly sub?: string;
      readonly href?: string;
      readonly tone?: Tone;
      /** The whole ID is shown, not shortened. */
      readonly full?: boolean;
      readonly list?: readonly (string | { readonly v: string; readonly tone?: Tone })[];
      readonly acts?: readonly {
        readonly label: string;
        readonly on: () => void;
        readonly off?: boolean;
        readonly title?: string;
        readonly kind?: 'primary' | 'danger' | 'ghost' | 'trust';
      }[];
    };
export interface Column {
  readonly k: string;
  readonly l: string;
  readonly w?: string;
  readonly al?: 'left' | 'right';
  /** Shown on a phone's card; false leaves it out there. */
  readonly ph?: boolean;
}
export interface Row {
  readonly key: string;
  readonly cells: Readonly<Record<string, Cell>>;
  readonly open?: () => void;
  readonly hi?: boolean;
}
export type TableState = 'ready' | 'loading' | 'empty' | 'error';

const BUTTON = {
  primary: ['var(--primary)', 'var(--on-primary)', 'var(--primary)'],
  danger: ['transparent', 'var(--danger)', 'var(--danger)'],
  ghost: ['transparent', 'var(--text)', 'var(--line-strong)'],
  trust: ['transparent', 'var(--trust)', 'var(--trust)'],
} as const;
const SKELETON = [
  ['140px', '90px', '70px'],
  ['120px', '110px', '60px'],
  ['150px', '80px', '80px'],
  ['130px', '100px', '64px'],
] as const;

/** Data Table (README §6): loading, empty and error-with-Try-again; on a phone, rows become cards. */
export function DataTable({
  cols,
  rows,
  state = 'ready',
  emptyTitle = 'Nothing to show yet.',
  emptyLine,
  errLine = 'This list didn’t load.',
  errCode,
  errRef,
  onRetry,
  foot,
  footR,
  minW = '0',
  breakAt,
  label,
}: {
  readonly cols: readonly Column[];
  readonly rows: readonly Row[];
  readonly state?: TableState;
  readonly emptyTitle?: string;
  readonly emptyLine?: string;
  readonly errLine?: string;
  readonly errCode?: string;
  readonly errRef?: string;
  readonly onRetry?: () => void;
  readonly foot?: string;
  readonly footR?: string;
  readonly minW?: string;
  readonly breakAt?: number;
  readonly label?: string;
}) {
  const width = useWidth();
  const [copied, setCopied] = useState('');
  const narrow = width < (breakAt === undefined ? 720 : breakAt + 80);
  const ready = state === 'ready' && rows.length > 0;
  const empty = state === 'empty' || (state === 'ready' && rows.length === 0);
  const cellOf = (raw: Cell, col: Column) => {
    const c =
      raw === null
        ? { t: 'text' as const, v: '—' }
        : typeof raw === 'string'
          ? { t: 'text' as const, v: raw }
          : raw;
    const t = c.t ?? 'text';
    const al = narrow ? 'left' : (col.al ?? 'left');
    const jc = al === 'right' ? 'flex-end' : 'flex-start';
    const v = c.v ?? '—';
    let body: ReactNode;
    switch (t) {
      case 'text':
        body = (
          <span
            style={{
              fontWeight: c.strong === true ? 500 : 400,
              color: 'var(--text)',
              textWrap: 'pretty',
            }}
          >
            {v}
          </span>
        );
        break;
      case 'mono':
        body = (
          <span
            style={{
              font: '400 var(--fs-id)/1.45 var(--font-code)',
              color: 'var(--text-2)',
              whiteSpace: 'nowrap',
            }}
          >
            {v}
          </span>
        );
        break;
      case 'id':
        body = (
          <button
            type="button"
            className="kh-id"
            onClick={(event) => {
              event.stopPropagation();
              void navigator.clipboard.writeText(v).catch(() => undefined);
              setCopied(v);
              window.setTimeout(() => {
                setCopied('');
              }, 1200);
            }}
            title={`${v} · click to copy`}
            style={{
              padding: '0',
              border: '0',
              background: 'none',
              font: '400 var(--fs-id)/1.45 var(--font-code)',
              color: 'var(--text)',
              whiteSpace: 'nowrap',
              textAlign: 'left',
            }}
          >
            {copied === v ? 'Copied' : c.full === true ? v : short(v)}
          </button>
        );
        break;
      case 'link':
        body = (
          <A
            href={c.href ?? '#'}
            onClick={(event) => {
              event.stopPropagation();
            }}
            style={{ fontWeight: '500' }}
          >
            {v}
          </A>
        );
        break;
      case 'chip':
        body = <Chip value={v} {...(c.tone === undefined ? {} : { tone: c.tone })} />;
        break;
      case 'chips':
        body = (
          <span style={{ display: 'flex', flexWrap: 'wrap', gap: '4px', justifyContent: jc }}>
            {(c.list ?? []).map((x, i) => {
              const value = typeof x === 'string' ? x : x.v;
              const tone = typeof x === 'string' ? 'info' : (x.tone ?? 'info');
              return (
                <span
                  key={`${value}-${String(i)}`}
                  style={{
                    padding: '3px 6px',
                    background: bgOf(tone),
                    color: fgOf(tone),
                    font: '500 11px/1.2 var(--font-code)',
                    letterSpacing: '.04em',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {value}
                </span>
              );
            })}
          </span>
        );
        break;
      case 'acts':
        body = (
          <span
            onClick={(event) => {
              event.stopPropagation();
            }}
            style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', justifyContent: jc }}
          >
            {(c.acts ?? []).map((a) => {
              const [bg, fg, bd] = BUTTON[a.kind ?? 'ghost'];
              return (
                <button
                  key={a.label}
                  type="button"
                  onClick={a.on}
                  disabled={a.off === true}
                  title={a.title ?? ''}
                  style={{
                    height: 'calc(var(--ctl-h) - 8px)',
                    padding: '0 10px',
                    border: `1px solid ${bd}`,
                    background: bg,
                    color: fg,
                    font: '500 12.5px/1 var(--font-body)',
                    whiteSpace: 'nowrap',
                    opacity: a.off === true ? 0.45 : 1,
                  }}
                >
                  {a.label}
                </button>
              );
            })}
          </span>
        );
        break;
    }
    return { al, body, sub: c.sub };
  };
  return (
    <div style={{ width: '100%', fontFamily: 'var(--font-body)' }}>
      <div
        style={{
          overflowX: narrow ? 'visible' : 'auto',
          overflowY: 'hidden',
          border: '1px solid var(--line)',
          background: 'var(--surface)',
        }}
      >
        <table
          aria-label={label}
          style={{
            display: narrow ? 'block' : 'table',
            width: '100%',
            minWidth: narrow ? '0' : minW,
            borderCollapse: 'collapse',
          }}
        >
          {!narrow && (ready || state === 'loading') && (
            <thead>
              <tr>
                {cols.map((h) => (
                  <th
                    key={h.k}
                    scope="col"
                    style={{
                      width: h.w ?? 'auto',
                      padding: '8px var(--cell-px)',
                      textAlign: h.al ?? 'left',
                      background: 'var(--sunken)',
                      borderBottom: '1px solid var(--line)',
                      font: '500 10.5px/1.3 var(--font-code)',
                      letterSpacing: '.1em',
                      textTransform: 'uppercase',
                      color: 'var(--text-3)',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {h.l}
                  </th>
                ))}
              </tr>
            </thead>
          )}
          {ready && (
            <tbody style={{ display: narrow ? 'block' : 'table-row-group' }}>
              {rows.map((r) => (
                <tr
                  key={r.key}
                  onClick={r.open}
                  className="kh-row"
                  style={{
                    display: narrow ? 'block' : 'table-row',
                    padding: narrow ? '10px 12px' : '0',
                    borderBottom: narrow ? '1px solid var(--line)' : '0',
                    cursor: r.open === undefined ? 'default' : 'pointer',
                    background: r.hi === true ? 'var(--st-wait-bg)' : 'transparent',
                  }}
                >
                  {cols.map((col) => {
                    const cell = cellOf(r.cells[col.k] ?? null, col);
                    return (
                      <td
                        key={col.k}
                        style={{
                          display: narrow ? (col.ph === false ? 'none' : 'grid') : 'table-cell',
                          gridTemplateColumns: '104px minmax(0,1fr)',
                          gap: '10px',
                          alignItems: 'baseline',
                          padding: narrow ? '3px 0' : 'var(--cell-py) var(--cell-px)',
                          borderBottom: narrow ? '0' : '1px solid var(--line)',
                          verticalAlign: 'top',
                          textAlign: cell.al,
                          fontSize: 'var(--fs)',
                          lineHeight: '1.4',
                          color: 'var(--text)',
                        }}
                      >
                        <span
                          style={{
                            display: narrow ? 'block' : 'none',
                            font: '500 10.5px/1.6 var(--font-code)',
                            letterSpacing: '.08em',
                            textTransform: 'uppercase',
                            color: 'var(--text-3)',
                          }}
                        >
                          {col.l}
                        </span>
                        <div style={{ minWidth: '0' }}>
                          {cell.body}
                          {cell.sub !== undefined && cell.sub !== '' && (
                            <span
                              style={{
                                display: 'block',
                                marginTop: '3px',
                                font: '400 var(--fs-small)/1.4 var(--font-body)',
                                color: 'var(--text-3)',
                              }}
                            >
                              {cell.sub}
                            </span>
                          )}
                        </div>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          )}
        </table>
        {state === 'loading' && (
          <div
            aria-busy="true"
            aria-label="Loading"
            style={{ display: 'flex', flexDirection: 'column' }}
          >
            {SKELETON.map(([a, b, c]) => (
              <div
                key={a + b}
                style={{
                  display: 'flex',
                  gap: '18px',
                  alignItems: 'center',
                  padding: 'calc(var(--cell-py) + 4px) var(--cell-px)',
                  borderBottom: '1px solid var(--line)',
                }}
              >
                <span style={{ width: a, height: '10px', background: 'var(--sunken)' }} />
                <span style={{ width: b, height: '10px', background: 'var(--sunken)' }} />
                <span style={{ width: '64px', height: '16px', background: 'var(--sunken)' }} />
                <span style={{ flex: '1' }} />
                <span style={{ width: c, height: '10px', background: 'var(--sunken)' }} />
              </div>
            ))}
          </div>
        )}
        {empty && (
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: '6px',
              padding: '28px var(--cell-px) 30px',
            }}
          >
            <span
              style={{
                font: '500 10.5px/1 var(--font-code)',
                letterSpacing: '.12em',
                textTransform: 'uppercase',
                color: 'var(--text-3)',
              }}
            >
              Nothing here
            </span>
            <span style={{ font: '500 15px/1.4 var(--font-body)', color: 'var(--text)' }}>
              {emptyTitle}
            </span>
            {emptyLine !== undefined && emptyLine !== '' && (
              <span
                style={{
                  maxWidth: '560px',
                  font: '400 13.5px/1.55 var(--font-body)',
                  color: 'var(--text-2)',
                  textWrap: 'pretty',
                }}
              >
                {emptyLine}
              </span>
            )}
          </div>
        )}
        {state === 'error' && (
          <div
            role="alert"
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              gap: '12px 18px',
              padding: '22px var(--cell-px)',
            }}
          >
            <div
              style={{ flex: '1 1 280px', display: 'flex', flexDirection: 'column', gap: '4px' }}
            >
              <span style={{ font: '500 14.5px/1.4 var(--font-body)', color: 'var(--st-bad-fg)' }}>
                {errLine}
              </span>
              <span
                style={{
                  font: '400 var(--fs-id)/1.5 var(--font-code)',
                  color: 'var(--text-2)',
                  wordBreak: 'break-all',
                }}
              >
                {[errCode, errRef].filter(Boolean).join(' · ')}
              </span>
            </div>
            <button
              type="button"
              onClick={onRetry}
              style={{
                height: 'var(--ctl-h)',
                padding: '0 16px',
                border: '1px solid var(--text)',
                background: 'transparent',
                color: 'var(--text)',
                font: '500 13px/1 var(--font-body)',
              }}
            >
              Try again
            </button>
          </div>
        )}
      </div>
      {ready && (foot !== undefined || footR !== undefined) && (
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            gap: '12px',
            padding: '8px 2px 0',
            font: '400 11.5px/1.4 var(--font-code)',
            color: 'var(--text-3)',
          }}
        >
          <span>{foot}</span>
          <span>{footR}</span>
        </div>
      )}
    </div>
  );
}

/** A list of keyed things, for the pages that render one per item. */
export function Each<T>({
  of,
  keyOf,
  children,
}: {
  readonly of: readonly T[];
  readonly keyOf: (item: T, index: number) => string;
  readonly children: (item: T, index: number) => ReactNode;
}) {
  return (
    <>
      {of.map((item, index) => (
        <Fragment key={keyOf(item, index)}>{children(item, index)}</Fragment>
      ))}
    </>
  );
}
