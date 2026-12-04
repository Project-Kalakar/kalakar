import { describe, expect, it } from '@jest/globals';
import sharp, { type Sharp } from 'sharp';
import { leftovers } from '../../src/domain/clean.js';
import { carriesCoordinates } from '../../src/domain/exif.js';
import { sniff } from '../../src/domain/formats.js';
import { hasDetector, judge } from '../../src/domain/gates.js';
import { primaryColour } from '../../src/domain/heif.js';
import {
  animatedWebp,
  apng,
  gradient,
  heic,
  jpeg,
  located,
  png,
  solid,
  webp,
  withJpegSegment,
  withPngChunk,
  withWebpChunk,
} from '../support/pictures.js';

const small = () => gradient(24, 16);
const translucent = () => solid(24, 16, [200, 30, 30, 128]);

describe('what a file is', () => {
  it('is read from its own bytes', async () => {
    expect(sniff(await jpeg(small()))).toEqual({
      type: 'image/jpeg',
      animated: false,
      lossless: false,
    });
    expect(sniff(await png(small()))).toEqual({
      type: 'image/png',
      animated: false,
      lossless: true,
    });
    expect(sniff(await webp(small()))).toEqual({
      type: 'image/webp',
      animated: false,
      lossless: false,
    });
    expect(sniff(await webp(small(), true))).toMatchObject({ type: 'image/webp', lossless: true });
    expect(sniff(heic('plain'))).toEqual({ type: 'image/heic', animated: false, lossless: false });
    expect(sniff(heic('two'))).toMatchObject({ type: 'image/heic', animated: false });
  });

  it('knows a picture meant to be played (decision 0039)', async () => {
    expect(sniff(await animatedWebp())).toMatchObject({ type: 'image/webp', animated: true });
    expect(sniff(apng(await png(small())))).toMatchObject({ type: 'image/png', animated: true });
    expect(sniff(heic('sequence'))).toMatchObject({ type: 'image/heic', animated: true });
  });

  it('is nothing it accepts when it is another kind of file', async () => {
    const others = [
      await small().avif().toBuffer(),
      await small().gif().toBuffer(),
      await small().tiff().toBuffer(),
      Buffer.from('%PDF-1.7\n'),
      Buffer.from('RIFF\x10\x00\x00\x00WAVEfmt ', 'latin1'),
      Buffer.from([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70]),
      Buffer.alloc(0),
    ];
    for (const file of others) expect(sniff(file)).toEqual({ type: null });
  });
});

describe('whether an upload carried coordinates', () => {
  it('is yes for a GPS block in any format, and no without one', async () => {
    for (const make of [jpeg, png, (p: Sharp) => webp(p)]) {
      const { exif } = await sharp(await make(located(small()))).metadata();
      expect(carriesCoordinates(exif)).toBe(true);
      const plain = await sharp(
        await make(small().withExif({ IFD0: { Copyright: 'Synthetic' } })),
      ).metadata();
      expect(plain.exif).toBeDefined();
      expect(carriesCoordinates(plain.exif)).toBe(false);
    }
    expect(carriesCoordinates(undefined)).toBe(false);
  });

  it('reads the bare EXIF of a HEIC', async () => {
    expect(carriesCoordinates((await sharp(heic('gps')).metadata()).exif)).toBe(true);
    expect(carriesCoordinates((await sharp(heic('plain')).metadata()).exif)).toBe(false);
  });

  it('reads big-endian EXIF, and a GPS block with neither a latitude nor a longitude is no', () => {
    expect(carriesCoordinates(tiff('MM', [0x0002]))).toBe(true);
    expect(carriesCoordinates(tiff('II', [0x0004]))).toBe(true);
    expect(carriesCoordinates(tiff('II', [0x0006]))).toBe(false); // altitude only
    expect(carriesCoordinates(tiff('MM', [0x0006]))).toBe(false);
  });

  it('is yes when the EXIF cannot be read: it cannot be shown to carry none', () => {
    expect(carriesCoordinates(Buffer.from('Exif\0\0garbage', 'latin1'))).toBe(true);
    const broken = tiff('II', [0x0002]);
    broken.writeUInt32LE(5000, 6 + 18); // the GPS pointer, past the end
    expect(carriesCoordinates(broken)).toBe(true);
  });

  it('is yes for coordinates in the XMP', () => {
    const xmp = (body: string) => Buffer.from(`<x:xmpmeta>${body}</x:xmpmeta>`);
    expect(carriesCoordinates(undefined, xmp('<rdf:Description exif:GPSLatitude="0,1.0N"/>'))).toBe(
      true,
    );
    expect(
      carriesCoordinates(undefined, xmp('<exif:GPSLongitude>0,1.0E</exif:GPSLongitude>')),
    ).toBe(true);
    expect(carriesCoordinates(undefined, xmp('<dc:title>Synthetic</dc:title>'))).toBe(false);
  });
});

/** EXIF with a GPS block holding only the tags given. */
function tiff(order: 'II' | 'MM', tags: number[]): Buffer {
  const little = order === 'II';
  const b = Buffer.alloc(26 + 2 + tags.length * 12 + 4);
  const u16 = (v: number, at: number) => (little ? b.writeUInt16LE(v, at) : b.writeUInt16BE(v, at));
  const u32 = (v: number, at: number) => (little ? b.writeUInt32LE(v, at) : b.writeUInt32BE(v, at));
  b.write(order, 0, 'latin1');
  u16(42, 2);
  u32(8, 4);
  u16(1, 8);
  u16(0x8825, 10);
  u16(4, 12);
  u32(1, 14);
  u32(26, 18);
  u16(tags.length, 26);
  tags.forEach((tag, i) => {
    u16(tag, 28 + i * 12);
    u16(5, 30 + i * 12);
    u32(3, 32 + i * 12);
  });
  return Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), b]);
}

describe('what is left in a made file', () => {
  it('is nothing in what sharp makes, opaque or not', async () => {
    for (const picture of [small, translucent]) {
      expect(leftovers(await picture().jpeg().toBuffer(), 'image/jpeg')).toEqual([]);
      expect(leftovers(await picture().png().toBuffer(), 'image/png')).toEqual([]);
      expect(leftovers(await picture().webp().toBuffer(), 'image/webp')).toEqual([]);
      expect(leftovers(await picture().avif().toBuffer(), 'image/avif')).toEqual([]);
    }
    expect(leftovers(await small().jpeg({ progressive: true }).toBuffer(), 'image/jpeg')).toEqual(
      [],
    );
  });

  it('names every JPEG segment that is not picture data, and anything after the end', async () => {
    const file = await small().jpeg().toBuffer();
    expect(leftovers(withJpegSegment(file, 0xe1, Buffer.from('Exif\0\0')), 'image/jpeg')).toEqual([
      'JPEG APP1',
    ]);
    expect(leftovers(withJpegSegment(file, 0xe0, Buffer.from('JFIF\0')), 'image/jpeg')).toEqual([
      'JPEG APP0',
    ]);
    expect(
      leftovers(withJpegSegment(file, 0xed, Buffer.from('Photoshop 3.0\0')), 'image/jpeg'),
    ).toEqual(['JPEG APP13']);
    expect(leftovers(withJpegSegment(file, 0xfe, Buffer.from('a comment')), 'image/jpeg')).toEqual([
      'JPEG comment',
    ]);
    expect(leftovers(Buffer.concat([file, file]), 'image/jpeg')).toEqual(['data after the end']);
    expect(leftovers(file.subarray(0, file.length - 2), 'image/jpeg')).toContain('no end');
    expect(
      leftovers(
        await small()
          .withExif({ IFD0: { Copyright: 'Synthetic' } })
          .jpeg()
          .toBuffer(),
        'image/jpeg',
      ),
    ).toEqual(['JPEG APP1']);
  });

  it('names every PNG chunk that is not picture data', async () => {
    const file = await png(small());
    expect(leftovers(withPngChunk(file, 'eXIf', Buffer.from('II*\0')), 'image/png')).toEqual([
      'PNG eXIf',
    ]);
    expect(
      leftovers(withPngChunk(file, 'tEXt', Buffer.from('Author\0Synthetic')), 'image/png'),
    ).toEqual(['PNG tEXt']);
    expect(leftovers(await small().withIccProfile('p3').png().toBuffer(), 'image/png')).toEqual([
      'PNG iCCP',
    ]);
    expect(leftovers(Buffer.concat([file, Buffer.from('more')]), 'image/png')).toEqual([
      'data after the end',
    ]);
  });

  it('names every WebP chunk and flag that is not picture data', async () => {
    const file = await webp(small());
    expect(leftovers(withWebpChunk(file, 'EXIF', Buffer.from('II*\0')), 'image/webp')).toEqual([
      'WebP EXIF',
    ]);
    expect(
      leftovers(
        await small()
          .withExif({ IFD0: { Copyright: 'Synthetic' } })
          .webp()
          .toBuffer(),
        'image/webp',
      ),
    ).toEqual(['WebP VP8X flags', 'WebP EXIF']);
    expect(leftovers(await small().withIccProfile('p3').webp().toBuffer(), 'image/webp')).toEqual([
      'WebP VP8X flags',
      'WebP ICCP',
    ]);
    expect(leftovers(Buffer.concat([file, Buffer.from('more')]), 'image/webp')).toContain(
      'data after the end',
    );
  });

  it('names every AVIF item, reference and property that is not picture data', async () => {
    const exif = await small()
      .withExif({ IFD0: { Copyright: 'Synthetic' } })
      .avif()
      .toBuffer();
    expect(leftovers(exif, 'image/avif')).toEqual(
      expect.arrayContaining(['AVIF item Exif', 'AVIF reference cdsc']),
    );
    expect(leftovers(await small().withIccProfile('p3').avif().toBuffer(), 'image/avif')).toContain(
      'AVIF colour profile',
    );
  });

  it('calls a file it cannot follow unreadable, never clean', () => {
    const noise = Buffer.from('ffd8ffdb0001', 'hex');
    expect(leftovers(noise, 'image/jpeg')).not.toEqual([]);
    expect(leftovers(Buffer.from('\0\0\0\x20ftypavif', 'latin1'), 'image/avif')).toEqual([
      'unreadable structure',
    ]);
    expect(leftovers(Buffer.from('RIFF'), 'image/webp')).not.toEqual([]);
  });
});

describe('the gates', () => {
  const v1 = { resolution: { threshold: 1080, detector_version: 'resolution.short_edge.v1' } };

  it('judge a piece photograph by all five, and measure the short edge', () => {
    expect(judge('piece_primary', v1, { width: 1920, height: 1080 })).toEqual([
      {
        gate: 'resolution',
        outcome: 'passed',
        measured: 1080,
        threshold: 1080,
        detector_version: 'resolution.short_edge.v1',
      },
      { gate: 'blur', outcome: 'not_configured', detector_version: 'none' },
      { gate: 'background', outcome: 'not_configured', detector_version: 'none' },
      { gate: 'colour_cast', outcome: 'not_configured', detector_version: 'none' },
      { gate: 'aspect', outcome: 'not_configured', detector_version: 'none' },
    ]);
    expect(judge('piece_primary', v1, { width: 1079, height: 4000 })[0]).toEqual({
      gate: 'resolution',
      outcome: 'failed',
      measured: 1079,
      threshold: 1080,
      detector_version: 'resolution.short_edge.v1',
      reason_code: 'MEDIA.RESOLUTION_BELOW_FLOOR',
    });
  });

  it('judge each public usage by its own gates (DM-15 §06)', () => {
    const names = (usage: Parameters<typeof judge>[0]) =>
      judge(usage, {}, { width: 10, height: 10 }).map(({ gate }) => gate);
    expect(names('banner')).toEqual(['resolution', 'blur', 'aspect']);
    expect(names('artisan_portrait')).toEqual(['resolution', 'blur']);
    expect(names('work_in_progress')).toEqual(['resolution', 'blur']);
  });

  it('refuse a detector this build does not have', () => {
    expect(hasDetector('resolution', 'resolution.short_edge.v1')).toBe(true);
    expect(hasDetector('resolution', 'resolution.long_edge.v1')).toBe(false);
    expect(hasDetector('blur', 'resolution.short_edge.v1')).toBe(false);
    expect(() =>
      judge(
        'banner',
        { blur: { threshold: 1, detector_version: 'blur.v1' } },
        { width: 1, height: 1 },
      ),
    ).toThrow('MEDIA.UNKNOWN_DETECTOR');
  });
});

describe("a HEIC's colour", () => {
  it('is its profile, its nclx primaries, or nothing', () => {
    expect(primaryColour(heic('p3-icc'))).toMatchObject({ kind: 'icc' });
    expect(primaryColour(heic('p3-nclx'))).toEqual({ kind: 'nclx', primaries: 12 });
    expect(primaryColour(heic('plain'))).toEqual({ kind: 'nclx', primaries: 1 });
  });

  it('throws on a file it cannot follow', () => {
    const file = heic('plain');
    expect(() => primaryColour(file.subarray(0, 60))).toThrow();
  });
});
