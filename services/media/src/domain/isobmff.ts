/**
 * Boxes of the ISO base media file format (ISO/IEC 14496-12), the container of HEIC and AVIF: just
 * enough to read a file's brands, its colour property and its list of items. Nothing here decodes.
 */
export interface Box {
  readonly type: string;
  readonly start: number;
  /** Where the box's content begins, after its size and type. */
  readonly body: number;
  readonly end: number;
}

export class MalformedBox extends Error {
  override readonly name = 'MalformedBox';
}

export function fourCc(bytes: Uint8Array, at: number): string {
  if (at + 4 > bytes.length) throw new MalformedBox('truncated');
  return String.fromCharCode(
    bytes[at] ?? 0,
    bytes[at + 1] ?? 0,
    bytes[at + 2] ?? 0,
    bytes[at + 3] ?? 0,
  );
}

export function view(bytes: Uint8Array): DataView {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

/** The boxes laid end to end between two offsets. Anything that does not fit is malformed. */
export function boxes(bytes: Uint8Array, from = 0, to = bytes.length): Box[] {
  const data = view(bytes);
  const found: Box[] = [];
  let at = from;
  while (at < to) {
    if (to - at < 8) throw new MalformedBox('a box header does not fit');
    let size = data.getUint32(at);
    let header = 8;
    if (size === 1) {
      if (to - at < 16) throw new MalformedBox('a large box header does not fit');
      const large = data.getBigUint64(at + 8);
      if (large > BigInt(to - at)) throw new MalformedBox('a box runs past its parent');
      size = Number(large);
      header = 16;
    } else if (size === 0) {
      size = to - at; // to the end of its parent
    }
    if (size < header || at + size > to) throw new MalformedBox('a box runs past its parent');
    found.push({ type: fourCc(bytes, at + 4), start: at, body: at + header, end: at + size });
    at += size;
  }
  return found;
}

/** A box's children; a "full box" has one byte of version and three of flags before them. */
export function children(bytes: Uint8Array, box: Box, fullBox = false): Box[] {
  return boxes(bytes, box.body + (fullBox ? 4 : 0), box.end);
}

export function only(list: readonly Box[], type: string): Box | undefined {
  const matching = list.filter((box) => box.type === type);
  if (matching.length > 1) throw new MalformedBox(`two ${type} boxes`);
  return matching[0];
}

/** The major brand and the compatible brands of a file that starts with `ftyp`, or null. */
export function brands(bytes: Uint8Array): { major: string; compatible: string[] } | null {
  if (bytes.length < 16 || fourCc(bytes, 4) !== 'ftyp') return null;
  const size = view(bytes).getUint32(0);
  if (size < 16 || size > bytes.length || size % 4 !== 0) return null;
  const compatible: string[] = [];
  for (let at = 16; at < size; at += 4) compatible.push(fourCc(bytes, at));
  return { major: fourCc(bytes, 8), compatible };
}
