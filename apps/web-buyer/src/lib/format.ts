/**
 * The design's helpers (kalakar-data.js), as the site formats things: whole rupees in en-IN
 * grouping, dates like `2 Dec 2026`, sizes like `182 × 120 × 64 mm`, codes as `XXXX-XXXX-XXXX`.
 */
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export const rupees = (n: number): string => '₹' + n.toLocaleString('en-IN');

/** An instant as its India calendar day, `2 Dec 2026`. */
export function date(iso: string | null | undefined): string {
  if (iso === null || iso === undefined || iso === '') return '';
  const [y, m, d] = indiaDay(iso);
  return `${String(d)} ${MON[m - 1] ?? ''} ${String(y)}`;
}

/** `Dec 2026`. */
export function month(iso: string | null | undefined): string {
  if (iso === null || iso === undefined || iso === '') return '';
  const [y, m] = indiaDay(iso);
  return `${MON[m - 1] ?? ''} ${String(y)}`;
}

function indiaDay(iso: string): [number, number, number] {
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) {
    const [y = 0, m = 1, d = 1] = iso.split('-').map(Number);
    return [y, m, d];
  }
  // DM-00 §07: a day is an India calendar day.
  const day = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(iso));
  const [y = 0, m = 1, d = 1] = day.split('-').map(Number);
  return [y, m, d];
}

export const code = (c: string): string => (c.match(/.{1,4}/g) ?? []).join('-');

export const size = (s: { length: number; width: number; height: number }): string =>
  `${String(s.length)} × ${String(s.width)} × ${String(s.height)} mm`;

export const grams = (g: number): string => g.toLocaleString('en-IN') + ' g';

const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** As the buyer types: uppercase; O→0; I and L→1; U→V; anything else removed; at most 12. */
export function norm(raw: string): string {
  return raw
    .toUpperCase()
    .replace(/O/g, '0')
    .replace(/[IL]/g, '1')
    .replace(/U/g, 'V')
    .replace(/[^0-9A-Z]/g, '')
    .split('')
    .filter((ch) => ALPHABET.includes(ch))
    .join('')
    .slice(0, 12);
}

/** The first word of a name, for "Read Asha's story". */
export const firstName = (name: string): string => name.split(' ')[0] ?? name;
