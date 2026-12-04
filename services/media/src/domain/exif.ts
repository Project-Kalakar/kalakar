const GPS_POINTER = 0x8825;
const LATITUDE = 0x0002;
const LONGITUDE = 0x0004;

/**
 * Whether an upload carried coordinates: DM-15 §07's `arrived_with_location`, a rate for ops. A
 * latitude or a longitude in the EXIF's GPS block, or in the XMP, says yes. Only the yes or no is
 * ever kept, never a coordinate. EXIF that cannot be read says yes: it cannot be shown to carry none.
 */
export function carriesCoordinates(exif?: Uint8Array, xmp?: Uint8Array): boolean {
  if (xmp !== undefined && /GPS(?:Latitude|Longitude)/.test(Buffer.from(xmp).toString('latin1'))) {
    return true;
  }
  if (exif === undefined || exif.length === 0) return false;
  try {
    return gpsIn(exif.subarray(tiffStart(exif)));
  } catch {
    return true;
  }
}

/** EXIF comes bare, after `Exif\0\0` (JPEG, WebP), or after a 4-byte offset (a HEIF Exif item). */
function tiffStart(exif: Uint8Array): number {
  const text = Buffer.from(exif.subarray(0, 6)).toString('latin1');
  if (text === 'Exif\0\0') return 6;
  if (text.startsWith('II*\0') || text.startsWith('MM\0*')) return 0;
  const start = 4 + Buffer.from(exif).readUInt32BE(0);
  const after = Buffer.from(exif.subarray(start, start + 6)).toString('latin1');
  return after === 'Exif\0\0' ? start + 6 : start;
}

function gpsIn(tiff: Uint8Array): boolean {
  const data = new DataView(tiff.buffer, tiff.byteOffset, tiff.byteLength);
  const order = Buffer.from(tiff.subarray(0, 2)).toString('latin1');
  if (order !== 'II' && order !== 'MM') throw new Error('not TIFF');
  const little = order === 'II';
  if (data.getUint16(2, little) !== 42) throw new Error('not TIFF');
  const entries = (ifd: number) => {
    const count = data.getUint16(ifd, little);
    if (ifd + 2 + count * 12 > tiff.length) throw new Error('an IFD runs past the end');
    return Array.from({ length: count }, (_, i) => {
      const at = ifd + 2 + i * 12;
      return {
        tag: data.getUint16(at, little),
        count: data.getUint32(at + 4, little),
        value: data.getUint32(at + 8, little),
      };
    });
  };
  const pointer = entries(data.getUint32(4, little)).find(({ tag }) => tag === GPS_POINTER);
  if (pointer === undefined) return false;
  return entries(pointer.value).some(
    ({ tag, count }) => (tag === LATITUDE || tag === LONGITUDE) && count > 0,
  );
}
