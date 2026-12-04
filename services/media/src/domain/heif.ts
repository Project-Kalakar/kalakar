import { boxes, children, fourCc, only, view, type Box } from './isobmff.js';

export type HeifColour =
  | { readonly kind: 'icc'; readonly profile: Uint8Array }
  | { readonly kind: 'nclx'; readonly primaries: number };

/**
 * The colour property of a HEIF file's primary picture (ISO/IEC 23008-12 §6.5.5): an ICC profile,
 * or the code of its primaries (ITU-T H.273). A grid without its own takes its first tile's. Null
 * when it has none, which means sRGB. A file that cannot be read throws.
 */
export function primaryColour(bytes: Uint8Array): HeifColour | null {
  const data = view(bytes);
  const meta = only(boxes(bytes), 'meta');
  if (meta === undefined) return null;
  const inside = children(bytes, meta, true);
  const pitm = only(inside, 'pitm');
  const iprp = only(inside, 'iprp');
  if (pitm === undefined || iprp === undefined) return null;
  const primary =
    (bytes[pitm.body] ?? 0) === 0 ? data.getUint16(pitm.body + 4) : data.getUint32(pitm.body + 4);
  const properties = children(bytes, iprp);
  const ipco = only(properties, 'ipco');
  const ipma = only(properties, 'ipma');
  if (ipco === undefined || ipma === undefined) return null;
  const listed = children(bytes, ipco);
  const associations = associationsOf(bytes, ipma);
  const colourOf = (item: number): HeifColour | null => {
    for (const index of associations.get(item) ?? []) {
      const property = listed[index - 1];
      if (property?.type === 'colr') return colour(bytes, property);
    }
    return null;
  };
  const own = colourOf(primary);
  if (own !== null) return own;
  const firstTile = tilesOf(bytes, only(inside, 'iref'), primary)[0];
  return firstTile === undefined ? null : colourOf(firstTile);
}

function colour(bytes: Uint8Array, colr: Box): HeifColour | null {
  const type = fourCc(bytes, colr.body);
  if (type === 'nclx') return { kind: 'nclx', primaries: view(bytes).getUint16(colr.body + 4) };
  if (type === 'prof' || type === 'rICC') {
    return { kind: 'icc', profile: bytes.subarray(colr.body + 4, colr.end) };
  }
  return null;
}

/** ipma: for each item, the 1-based indices of its properties in ipco. */
function associationsOf(bytes: Uint8Array, ipma: Box): Map<number, number[]> {
  const data = view(bytes);
  const version = bytes[ipma.body] ?? 0;
  const wide = ((bytes[ipma.body + 3] ?? 0) & 1) === 1;
  const found = new Map<number, number[]>();
  let at = ipma.body + 4;
  const entries = data.getUint32(at);
  at += 4;
  for (let entry = 0; entry < entries; entry++) {
    const item = version < 1 ? data.getUint16(at) : data.getUint32(at);
    at += version < 1 ? 2 : 4;
    const count = bytes[at++] ?? 0;
    const indices: number[] = [];
    for (let i = 0; i < count; i++) {
      indices.push(wide ? data.getUint16(at) & 0x7fff : (bytes[at] ?? 0) & 0x7f);
      at += wide ? 2 : 1;
    }
    found.set(item, indices);
  }
  return found;
}

/** iref's `dimg` references from a grid to its tiles, in order. */
function tilesOf(bytes: Uint8Array, iref: Box | undefined, item: number): number[] {
  if (iref === undefined) return [];
  const data = view(bytes);
  const wide = (bytes[iref.body] ?? 0) !== 0;
  for (const reference of children(bytes, iref, true)) {
    let at = reference.body;
    const from = wide ? data.getUint32(at) : data.getUint16(at);
    at += wide ? 4 : 2;
    if (reference.type !== 'dimg' || from !== item) continue;
    const count = data.getUint16(at);
    at += 2;
    return Array.from({ length: count }, (_, i) =>
      wide ? data.getUint32(at + i * 4) : data.getUint16(at + i * 2),
    );
  }
  return [];
}
