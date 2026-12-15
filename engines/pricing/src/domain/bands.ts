import { createHash } from 'node:crypto';
import type { PriceBand } from '@kalakar/contracts';
import { PricingError } from './errors.js';

export const RULE_SET = 'pricing.bands';
const BASES: readonly PriceBand['basis'][] = [
  'artisan_payout',
  'unit_cost',
  'blended_component_cost',
];
const CRAFT = /^craft_[0-7][0-9A-HJKMNP-TV-Z]{25}$/;

export interface Bands {
  readonly bands: readonly PriceBand[];
  readonly floorMinor: bigint;
  readonly craftBand: Readonly<Record<string, string>>;
}

const bad = (): never => {
  throw new PricingError('PRICING.BAD_RULE');
};
const whole = (value: unknown): number =>
  typeof value === 'number' && Number.isInteger(value) ? value : bad();

/** What ENG-03 reads of a version's body; the schema's CHECK holds the rest (DM-18 §08, R08 to R14). */
export function bandsOf(body: unknown): Bands {
  if (typeof body !== 'object' || body === null) return bad();
  const raw = body as Record<string, unknown>;
  if (!Array.isArray(raw['bands']) || raw['bands'].length === 0) return bad();
  const bands = (raw['bands'] as unknown[]).map((one): PriceBand => {
    if (typeof one !== 'object' || one === null) return bad();
    const band = one as Record<string, unknown>;
    const basis = band['basis'];
    const cls = band['class'];
    if (typeof cls !== 'string' || !BASES.includes(basis as PriceBand['basis'])) return bad();
    const minBp = whole(band['multiplier_min_bp']);
    const maxBp = whole(band['multiplier_max_bp']);
    if (maxBp < minBp) return bad();
    return { class: cls, basis: basis as PriceBand['basis'], minBp, maxBp };
  });
  const floor = whole(raw['floor_minor']);
  if (floor <= 0 || floor % 100 !== 0) return bad();
  const map = raw['craft_band'];
  if (typeof map !== 'object' || map === null) return bad();
  const craftBand = map as Record<string, unknown>;
  for (const [craft, cls] of Object.entries(craftBand)) {
    if (!CRAFT.test(craft) || !bands.some((band) => band.class === cls)) return bad();
  }
  return { bands, floorMinor: BigInt(floor), craftBand: craftBand as Record<string, string> };
}

/**
 * A band's range on a payout. With no rounding figure (`rounding` null at version 1) both ends stay
 * inside the band to the whole rupee: the bottom up, the top down (DM-00 §05).
 */
export function rangeFor(
  payoutMinor: bigint,
  band: PriceBand,
): { readonly minMinor: bigint; readonly maxMinor: bigint } {
  const up = (bp: number) => ((payoutMinor * BigInt(bp) + 999_999n) / 1_000_000n) * 100n;
  const down = (bp: number) => ((payoutMinor * BigInt(bp)) / 1_000_000n) * 100n;
  return { minMinor: up(band.minBp), maxMinor: down(band.maxBp) };
}

/** The next version's body: the one in force with only its craft map replaced. */
export function withCraftBand(
  body: Readonly<Record<string, unknown>>,
  craftBand: Readonly<Record<string, string>>,
): Record<string, unknown> {
  return { ...body, craft_band: { ...craftBand } };
}

/** What a second founder approves: the version and exactly its body, keys in order. */
export function subjectOf(versionNo: number, body: Readonly<Record<string, unknown>>): string {
  const exact = JSON.stringify(sorted(body));
  return `${RULE_SET}@${versionNo.toString()}:${createHash('sha256').update(exact).digest('hex')}`;
}

function sorted(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sorted);
  if (typeof value !== 'object' || value === null) return value;
  return Object.fromEntries(
    Object.keys(value)
      .toSorted()
      .map((key) => [key, sorted((value as Record<string, unknown>)[key])]),
  );
}
