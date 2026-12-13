// The hub console's shared helpers, after the design's hub-data.js (README §3, §4): how an ID is
// shortened, how a time is said in IST, how a status gets its tone, the per-device preferences and the
// feedback after a scan. One copy of each, used by every page.

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const IST = 'Asia/Kolkata';

/** `piece_01J…4RF`: the prefix, five characters and the last four. */
export function short(value: string | null | undefined): string {
  if (value === null || value === undefined || value === '') return '';
  const at = value.indexOf('_');
  if (at === -1) return value;
  const rest = value.slice(at + 1);
  return rest.length <= 10
    ? value
    : `${value.slice(0, at + 1)}${rest.slice(0, 5)}…${rest.slice(-4)}`;
}

function parts(at: string | Date): Record<string, string> {
  const found: Record<string, string> = {};
  for (const part of new Intl.DateTimeFormat('en-GB', {
    timeZone: IST,
    day: 'numeric',
    month: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(typeof at === 'string' ? new Date(at) : at)) {
    found[part.type] = part.value;
  }
  return found;
}

/** `11 Dec 2026`, the day in India. A bare date (`2026-12-11`) is that day. */
export function day(at: string | Date | null | undefined): string {
  if (at === null || at === undefined || at === '') return '—';
  if (typeof at === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(at)) {
    const [y, m, d] = at.split('-');
    return `${String(Number(d))} ${MONTHS[Number(m) - 1] ?? ''} ${y ?? ''}`;
  }
  const p = parts(at);
  return `${p['day'] ?? ''} ${MONTHS[Number(p['month']) - 1] ?? ''} ${p['year'] ?? ''}`;
}

/** `11 Dec 2026, 14:30`, in India. */
export function dayTime(at: string | Date | null | undefined): string {
  if (at === null || at === undefined || at === '') return '—';
  const p = parts(at);
  return `${day(at)}, ${p['hour'] ?? ''}:${p['minute'] ?? ''}`;
}

/** `14:30`, in India. */
export function istTime(at: string | Date | number): string {
  const p = parts(typeof at === 'number' ? new Date(at) : at);
  return `${p['hour'] ?? ''}:${p['minute'] ?? ''}`;
}

/** Paise as whole rupees (README §6). */
export function rupees(paise: string | number | bigint | null | undefined): string {
  if (paise === null || paise === undefined || paise === '') return '—';
  const minor = BigInt(paise);
  const whole = (minor + 50n) / 100n;
  return '₹' + Number(whole).toLocaleString('en-IN');
}

/** `K7MX-29QD-H4RF`, as a tag is printed. */
export function tagCode(code: string | null | undefined): string {
  return (code ?? '').match(/.{1,4}/g)?.join('-') ?? '';
}

/** What a scanner or a person typed, made into one form: uppercase, O→0, I and L→1, no separators. */
export function normalise(raw: string): string {
  return raw
    .trim()
    .toUpperCase()
    .replace(/O/g, '0')
    .replace(/[IL]/g, '1')
    .replace(/[^0-9A-Z_]/g, '');
}

/** A tag's twelve characters, or a `piece_…` ID with its lower-case prefix kept. */
export function scanCode(raw: string): string {
  const typed = raw.trim();
  const id = /^piece[_-]?(.+)$/i.exec(typed);
  return id?.[1] !== undefined ? `piece_${normalise(id[1])}` : normalise(typed);
}

export type Tone = 'ok' | 'wait' | 'bad' | 'off' | 'info' | 'brand';
const TONE: Readonly<Record<Exclude<Tone, 'info'>, readonly string[]>> = {
  ok: [
    'matched',
    'passed',
    'sound',
    'received',
    'delivered',
    'reconciled',
    'available',
    'active',
    'resolved',
    'ready',
    'packed',
    'healthy',
    'printed',
  ],
  wait: [
    'open',
    'sealed',
    'dispatched',
    'in transit',
    'arrived',
    'reconciling',
    'picked up',
    'out for delivery',
    'delivery attempted',
    'in progress',
    'failed (minor)',
    'minor',
    'fragile',
    'waiting',
    'expiring',
    'below reorder',
    'already received',
    'reserved',
    'documented',
    'handed over',
  ],
  bad: [
    'disputed',
    'missing',
    'damaged',
    'misidentified',
    'unexpected',
    'failed (major)',
    'major',
    'lost',
    'escalated',
    'overdue',
    'expired',
    'very fragile',
    'quarantine',
    'wrong item',
    'stuck',
    'rejected',
  ],
  off: [
    'draft',
    'closed',
    'cancelled',
    'depleted',
    'written off',
    'returned',
    'inactive',
    'robust',
    'retired',
  ],
  brand: ['sold', 'label generated'],
};

/** One tone for a status, everywhere (README §3: keep it as one shared function). */
export function toneOf(status: string | null | undefined): Tone {
  const said = (status ?? '').toLowerCase();
  for (const [tone, words] of Object.entries(TONE)) {
    if (words.includes(said)) return tone as Tone;
  }
  return 'info';
}

export const fgOf = (tone: Tone) => `var(--st-${tone}-fg)`;
export const bgOf = (tone: Tone) => `var(--st-${tone}-bg)`;

/** A state as the design says it: `in_transit` → `in transit`, `failed_major` → `failed (major)`. */
export function said(state: string | null | undefined): string {
  if (state === null || state === undefined) return '—';
  const failed = /^failed_(minor|major)$/.exec(state);
  if (failed?.[1] !== undefined) return `failed (${failed[1]})`;
  return state.replace(/_/g, ' ');
}

export interface Prefs {
  readonly theme: 'light' | 'dark';
  readonly flash: boolean;
  readonly sound: boolean;
  readonly vibrate: boolean;
}
const DEFAULTS: Prefs = { theme: 'light', flash: true, sound: true, vibrate: true };
const PREFS_KEY = 'khub.prefs';

export function prefs(): Prefs {
  try {
    const kept = localStorage.getItem(PREFS_KEY);
    const parsed: unknown = kept === null ? {} : JSON.parse(kept);
    return { ...DEFAULTS, ...(typeof parsed === 'object' && parsed !== null ? parsed : {}) };
  } catch {
    return DEFAULTS;
  }
}

export function applyTheme(): void {
  document.documentElement.setAttribute('data-theme', prefs().theme === 'dark' ? 'dark' : 'light');
}

export function setPrefs(change: Partial<Prefs>): void {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify({ ...prefs(), ...change }));
  } catch {
    // A private window keeps nothing: the choice lasts for this page only.
  }
  applyTheme();
  dispatchEvent(new Event('khub:prefs'));
}

let audio: AudioContext | null = null;
function beep(kind: 'ok' | 'bad' | 'wait'): void {
  try {
    audio ??= new AudioContext();
    const context = audio;
    const sequence: readonly (readonly [number, number, number])[] =
      kind === 'ok'
        ? [
            [880, 0, 0.08],
            [1320, 0.1, 0.09],
          ]
        : kind === 'bad'
          ? [[196, 0, 0.32]]
          : [[660, 0, 0.12]];
    for (const [frequency, at, length] of sequence) {
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      oscillator.type = kind === 'bad' ? 'square' : 'sine';
      oscillator.frequency.value = frequency;
      gain.gain.setValueAtTime(0.0001, context.currentTime + at);
      gain.gain.exponentialRampToValueAtTime(0.18, context.currentTime + at + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, context.currentTime + at + length);
      oscillator.connect(gain).connect(context.destination);
      oscillator.start(context.currentTime + at);
      oscillator.stop(context.currentTime + at + length + 0.02);
    }
  } catch {
    // No sound here: the card and the flash still say it.
  }
}

/** After every scan (README §4): a full-screen flash, a sound and a vibration, each switchable. */
export function feedback(kind: 'ok' | 'bad' | 'wait'): void {
  const p = prefs();
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (p.flash && !reduce) {
    const flash = document.createElement('div');
    flash.setAttribute('aria-hidden', 'true');
    flash.dataset['flash'] = kind;
    flash.style.cssText = `position:fixed;inset:0;z-index:400;pointer-events:none;background:var(--flash-${kind})`;
    document.body.appendChild(flash);
    flash.animate([{ opacity: 0.9 }, { opacity: 0 }], {
      duration: 520,
      easing: 'cubic-bezier(.16,1,.3,1)',
    }).onfinish = () => {
      flash.remove();
    };
  }
  if (p.sound) beep(kind);
  if (p.vibrate && 'vibrate' in navigator) {
    navigator.vibrate(kind === 'ok' ? 40 : kind === 'bad' ? [90, 60, 90] : 60);
  }
}

/** A UUIDv7, made here once for a step, so sending it again after a lost connection repeats nothing. */
export function uuidV7(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  const now = BigInt(Date.now());
  for (let i = 0; i < 6; i += 1) bytes[i] = Number((now >> BigInt(8 * (5 - i))) & 0xffn);
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x70;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** The UUID a display ID (`piece_…`) spells: 26 Crockford symbols, 128 bits (DM-00 §06). */
export function uuidOf(display: string): string {
  const body = display.slice(display.indexOf('_') + 1);
  let value = 0n;
  for (const symbol of body) value = value * 32n + BigInt(CROCKFORD.indexOf(symbol));
  const hex = value.toString(16).padStart(32, '0');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
