import { brands, fourCc, view } from './isobmff.js';

/** The four kinds of picture `media.intake` v1 accepts (decision 0031, DM-15's image vocabulary). */
export const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/heic'] as const;
export type ImageType = (typeof IMAGE_TYPES)[number];

export type Sniffed =
  | {
      readonly type: ImageType;
      /** Several frames meant to be played (decision 0039: refused). */
      readonly animated: boolean;
      /** Stored without loss, so its master is a PNG (decision 0039). */
      readonly lossless: boolean;
    }
  | { readonly type: null };

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
// HEIF brands of HEVC pictures (ISO/IEC 23008-12 annex B); the sequence brands include a track.
const HEVC_STILL = ['heic', 'heix', 'heim', 'heis'];
const HEVC_SEQUENCE = ['hevc', 'hevx', 'hevm', 'hevs'];

/** What a file is, from its own first bytes: never from its name or its declared type. */
export function sniff(bytes: Uint8Array): Sniffed {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { type: 'image/jpeg', animated: false, lossless: false };
  }
  if (bytes.length >= 8 && PNG_SIGNATURE.every((b, i) => bytes[i] === b)) {
    return { type: 'image/png', animated: pngChunks(bytes).includes('acTL'), lossless: true };
  }
  if (bytes.length >= 12 && fourCc(bytes, 0) === 'RIFF' && fourCc(bytes, 8) === 'WEBP') {
    const chunks = riffChunks(bytes);
    const extended = chunks.find(({ id }) => id === 'VP8X');
    const animated =
      chunks.some(({ id }) => id === 'ANIM' || id === 'ANMF') ||
      (extended !== undefined && ((bytes[extended.at] ?? 0) & 0x02) !== 0);
    const ids = chunks.map(({ id }) => id);
    return {
      type: 'image/webp',
      animated,
      lossless: ids.includes('VP8L') && !ids.includes('VP8 '),
    };
  }
  const brand = brands(bytes);
  if (brand !== null) {
    const all = [brand.major, ...brand.compatible];
    const hevc = all.some((b) => HEVC_STILL.includes(b) || HEVC_SEQUENCE.includes(b));
    if (hevc) {
      const sequence = HEVC_SEQUENCE.includes(brand.major) || all.includes('msf1');
      return { type: 'image/heic', animated: sequence, lossless: false };
    }
  }
  return { type: null };
}

/** The names of a PNG's chunks, as far as they can be read. */
export function pngChunks(bytes: Uint8Array): string[] {
  const data = view(bytes);
  const names: string[] = [];
  for (let at = 8; at + 12 <= bytes.length;) {
    const length = data.getUint32(at);
    names.push(fourCc(bytes, at + 4));
    at += 12 + length;
  }
  return names;
}

/** A RIFF file's chunks: each name and where its data starts. */
export function riffChunks(bytes: Uint8Array): { id: string; at: number; size: number }[] {
  const data = view(bytes);
  const chunks: { id: string; at: number; size: number }[] = [];
  for (let at = 12; at + 8 <= bytes.length;) {
    const size = data.getUint32(at + 4, true);
    chunks.push({ id: fourCc(bytes, at), at: at + 8, size });
    at += 8 + size + (size % 2);
  }
  return chunks;
}
