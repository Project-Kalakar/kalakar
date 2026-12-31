export interface WindowBytes {
  start: number;
  end: number;
  partial: boolean;
}
// The browser requests a single inclusive window. Never ask storage for an
// unchecked offset, a multipart response or a byte beyond the known output.
export function byteWindow(header: string | undefined, size: number): WindowBytes | null {
  if (!Number.isSafeInteger(size) || size <= 0) return null;
  if (header === undefined) return { start: 0, end: size - 1, partial: false };
  if (header.length > 96) return null;
  const match = /^bytes=(\d*)-(\d*)$/i.exec(header.trim());
  if (!match || (!match[1] && !match[2])) return null;
  if (!match[1]) {
    const count = Number(match[2]);
    if (!Number.isSafeInteger(count) || count <= 0) return null;
    return { start: Math.max(size - count, 0), end: size - 1, partial: true };
  }
  const start = Number(match[1]);
  const requested = match[2] ? Number(match[2]) : size - 1;
  if (
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(requested) ||
    start >= size ||
    start > requested
  )
    return null;
  return { start, end: Math.min(requested, size - 1), partial: true };
}
