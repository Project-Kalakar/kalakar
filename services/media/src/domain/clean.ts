import { boxes, children, fourCc, MalformedBox, only, view } from './isobmff.js';
import { riffChunks } from './formats.js';

export type OutputType = 'image/jpeg' | 'image/png' | 'image/webp' | 'image/avif';

/**
 * DM-15 §07's verification: a second, independent read of what was made, because "a stripper that
 * silently stopped working looks exactly like one that found nothing". It knows each format's
 * structure and names everything that is not picture data: EXIF, XMP, IPTC, comments, colour
 * profiles, thumbnails, anything after the end. An empty list is a clean file.
 */
export function leftovers(bytes: Uint8Array, type: OutputType): string[] {
  try {
    switch (type) {
      case 'image/jpeg':
        return jpeg(bytes);
      case 'image/png':
        return png(bytes);
      case 'image/webp':
        return webp(bytes);
      case 'image/avif':
        return avif(bytes);
    }
  } catch (error) {
    if (error instanceof MalformedBox || error instanceof RangeError)
      return ['unreadable structure'];
    throw error;
  }
}

// Frames (baseline, extended, progressive), tables, restart interval, scans. No APPn, no COM.
const JPEG_SEGMENTS = new Set([0xc0, 0xc1, 0xc2, 0xc4, 0xdb, 0xdd, 0xda]);

function jpeg(b: Uint8Array): string[] {
  if (b[0] !== 0xff || b[1] !== 0xd8) return ['not a JPEG'];
  const found: string[] = [];
  let at = 2;
  while (at < b.length) {
    if (b[at] !== 0xff) return [...found, 'bytes between segments'];
    while (b[at] === 0xff) at++;
    const marker = b[at++];
    if (marker === undefined) break;
    if (marker === 0xd9) return at === b.length ? found : [...found, 'data after the end'];
    if (marker >= 0xd0 && marker <= 0xd7) continue;
    if (at + 2 > b.length) break;
    const end = at + (((b[at] ?? 0) << 8) | (b[at + 1] ?? 0));
    if (end < at + 2 || end > b.length) return [...found, 'a segment runs past the end'];
    if (!JPEG_SEGMENTS.has(marker)) found.push(jpegName(marker));
    at = end;
    if (marker !== 0xda) continue;
    // The scan's coded data, to the next marker that is neither stuffing nor a restart.
    while (at < b.length) {
      const next = b[at + 1];
      if (b[at] !== 0xff || next === 0xff) at += 1;
      else if (next === 0x00 || (next !== undefined && next >= 0xd0 && next <= 0xd7)) at += 2;
      else break;
    }
  }
  return [...found, 'no end'];
}

function jpegName(marker: number): string {
  if (marker >= 0xe0 && marker <= 0xef) return `JPEG APP${String(marker - 0xe0)}`;
  if (marker === 0xfe) return 'JPEG comment';
  return `JPEG marker ${marker.toString(16).toUpperCase()}`;
}

// sharp writes pHYs, the pixel density: nine bytes of two numbers and a unit.
const PNG_CHUNKS = new Set(['IHDR', 'PLTE', 'tRNS', 'IDAT', 'IEND', 'pHYs']);

function png(b: Uint8Array): string[] {
  const data = view(b);
  const found: string[] = [];
  for (let at = 8; at < b.length;) {
    if (at + 12 > b.length) return [...found, 'a chunk runs past the end'];
    const end = at + 12 + data.getUint32(at);
    const name = fourCc(b, at + 4);
    if (end > b.length) return [...found, 'a chunk runs past the end'];
    if (!PNG_CHUNKS.has(name)) found.push(`PNG ${name}`);
    if (name === 'IEND') return end === b.length ? found : [...found, 'data after the end'];
    at = end;
  }
  return [...found, 'no end'];
}

const WEBP_CHUNKS = new Set(['VP8 ', 'VP8L', 'VP8X', 'ALPH']);
const WEBP_ALPHA_FLAG = 0x10;

function webp(b: Uint8Array): string[] {
  if (fourCc(b, 0) !== 'RIFF' || fourCc(b, 8) !== 'WEBP') return ['not a WebP'];
  const found: string[] = [];
  if (view(b).getUint32(4, true) + 8 !== b.length) found.push('data after the end');
  for (const { id, at, size } of riffChunks(b)) {
    if (at + size > b.length) return [...found, 'a chunk runs past the end'];
    if (!WEBP_CHUNKS.has(id)) found.push(`WebP ${id}`);
    else if (id === 'VP8X' && ((b[at] ?? 0) & ~WEBP_ALPHA_FLAG) !== 0)
      found.push('WebP VP8X flags');
  }
  return found;
}

const AVIF_TOP = new Set(['ftyp', 'meta', 'mdat']);
const AVIF_META = new Set(['hdlr', 'pitm', 'iloc', 'iinf', 'iprp', 'iref', 'idat']);
const AVIF_ITEMS = new Set(['av01', 'grid']);
const AVIF_REFERENCES = new Set(['auxl', 'dimg', 'prem']);
const AVIF_PROPERTIES = new Set(['ispe', 'pixi', 'av1C', 'colr', 'auxC', 'irot', 'imir', 'clap']);

function avif(b: Uint8Array): string[] {
  const found: string[] = [];
  const top = boxes(b);
  if (top[0]?.type !== 'ftyp') return ['not an AVIF'];
  for (const box of top) if (!AVIF_TOP.has(box.type)) found.push(`AVIF box ${box.type}`);
  const meta = only(top, 'meta');
  if (meta === undefined) return [...found, 'AVIF without meta'];
  const inside = children(b, meta, true);
  for (const box of inside) if (!AVIF_META.has(box.type)) found.push(`AVIF meta ${box.type}`);
  const iinf = only(inside, 'iinf');
  if (iinf !== undefined) {
    const version = b[iinf.body] ?? 0;
    for (const infe of boxes(b, iinf.body + (version === 0 ? 6 : 8), iinf.end)) {
      const entryVersion = b[infe.body] ?? 0;
      if (infe.type !== 'infe' || entryVersion < 2) {
        found.push('AVIF item without a type');
        continue;
      }
      const type = fourCc(b, infe.body + 4 + (entryVersion === 2 ? 2 : 4) + 2);
      if (!AVIF_ITEMS.has(type)) found.push(`AVIF item ${type}`);
    }
  }
  const iref = only(inside, 'iref');
  if (iref !== undefined) {
    for (const ref of children(b, iref, true)) {
      if (!AVIF_REFERENCES.has(ref.type)) found.push(`AVIF reference ${ref.type}`);
    }
  }
  const iprp = only(inside, 'iprp');
  const ipco = iprp === undefined ? undefined : only(children(b, iprp), 'ipco');
  for (const property of ipco === undefined ? [] : children(b, ipco)) {
    if (!AVIF_PROPERTIES.has(property.type)) found.push(`AVIF property ${property.type}`);
    else if (property.type === 'colr' && fourCc(b, property.body) !== 'nclx') {
      found.push('AVIF colour profile');
    }
  }
  return found;
}
