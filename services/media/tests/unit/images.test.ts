import { createHash } from 'node:crypto';
import { describe, expect, it } from '@jest/globals';
import sharp from 'sharp';
import { leftovers } from '../../src/domain/clean.js';
import type { ImageType } from '../../src/domain/formats.js';
import {
  encodeMaster,
  encodeVariant,
  images,
  MAX_PIXELS,
  type MasterEncoder,
  type VariantEncoder,
} from '../../src/infrastructure/images.js';
import {
  animatedWebp,
  apng,
  firstPixel,
  gradient,
  heic,
  jpeg,
  located,
  png,
  solid,
  webp,
  withJpegSegment,
} from '../support/pictures.js';

const MiB = 1024 * 1024;
const pipeline = images();
const sanitise = (file: Buffer, declared: ImageType) => pipeline.sanitise(file, declared, 20 * MiB);
async function clean(file: Buffer, declared: ImageType) {
  const result = await sanitise(file, declared);
  if (result.kind !== 'clean') throw new Error(`refused: ${result.code}`);
  return result;
}
const near = (actual: number[], expected: number[], within: number) =>
  actual.every((value, i) => Math.abs(value - (expected[i] ?? 0)) <= within);

describe('a sanitised master', () => {
  it.each<[string, () => Promise<Buffer>, ImageType, string]>([
    ['JPEG', () => jpeg(located(gradient(64, 48))), 'image/jpeg', 'image/jpeg'],
    ['PNG', () => png(located(gradient(64, 48))), 'image/png', 'image/png'],
    ['lossy WebP', () => webp(located(gradient(64, 48))), 'image/webp', 'image/jpeg'],
    ['lossless WebP', () => webp(located(gradient(64, 48)), true), 'image/webp', 'image/png'],
    ['HEIC', () => Promise.resolve(heic('gps')), 'image/heic', 'image/jpeg'],
  ])(
    'is made from a %s, keeps nothing of its metadata, and says it carried coordinates',
    async (_name, make, declared, master) => {
      const result = await clean(await make(), declared);
      expect(result.master.contentType).toBe(master);
      expect(result.arrivedWithLocation).toBe(true);
      const { bytes, width, height, sha256 } = result.master;
      expect(leftovers(bytes, master as 'image/jpeg')).toEqual([]);
      const read = await sharp(bytes).metadata();
      expect([read.width, read.height]).toEqual([width, height]);
      expect(read.exif ?? read.xmp ?? read.icc ?? read.iptc).toBeUndefined();
      expect(bytes.includes('Exif')).toBe(false);
      expect(sha256).toBe(createHash('sha256').update(bytes).digest('hex'));
    },
  );

  it('says no coordinates when there were none', async () => {
    expect((await clean(await jpeg(gradient(32, 32)), 'image/jpeg')).arrivedWithLocation).toBe(
      false,
    );
    expect((await clean(heic('plain'), 'image/heic')).arrivedWithLocation).toBe(false);
  });

  it('is turned as the camera meant', async () => {
    const turned = await gradient(40, 20).jpeg().withMetadata({ orientation: 6 }).toBuffer();
    const { master } = await clean(turned, 'image/jpeg');
    expect([master.width, master.height]).toEqual([20, 40]);
    // Turned a quarter clockwise: the source's bottom-left corner (no red, all green) is top-left.
    const rotated = await clean(heic('rotated'), 'image/heic');
    expect([rotated.master.width, rotated.master.height]).toEqual([64, 96]);
    expect(near(await firstPixel(rotated.master.bytes), [0, 255, 128], 12)).toBe(true);
  });

  it('is in sRGB, converted through the profile or the primaries it came with', async () => {
    // sRGB (200, 100, 50) stored in Display P3 as about (187, 106, 63).
    const p3 = await solid(16, 16, [200, 100, 50]).withIccProfile('p3').png().toBuffer();
    for (const [file, declared] of [
      [p3, 'image/png'],
      [heic('p3-icc'), 'image/heic'],
      [heic('p3-nclx'), 'image/heic'],
    ] as const) {
      const { master } = await clean(file, declared);
      expect(near(await firstPixel(master.bytes), [200, 100, 50], 4)).toBe(true);
    }
  });

  it('is a PNG with its transparency when the upload had any, and a JPEG when it was all opaque', async () => {
    const half = await webp(solid(16, 16, [200, 30, 30, 128]));
    expect((await clean(half, 'image/webp')).master.contentType).toBe('image/png');
    const opaque = await webp(solid(16, 16, [200, 30, 30, 255]));
    expect((await clean(opaque, 'image/webp')).master.contentType).toBe('image/jpeg');
    const { master } = await clean(heic('alpha'), 'image/heic');
    expect(master.contentType).toBe('image/png');
    expect((await sharp(master.bytes).metadata()).hasAlpha).toBe(true);
  });

  it("of a HEIC holding two pictures is its primary's", async () => {
    const { master } = await clean(heic('two'), 'image/heic');
    expect(near(await firstPixel(master.bytes), [220, 30, 30], 6)).toBe(true);
  });

  it(`opens a picture of exactly ${String(MAX_PIXELS)} pixels (decision 0039)`, async () => {
    const largest = await solid(10_000, 5_000, [90, 90, 90])
      .png({ compressionLevel: 9 })
      .toBuffer();
    expect((await clean(largest, 'image/png')).master.width).toBe(10_000);
  }, 60_000);
});

describe('an upload that cannot be made safe', () => {
  it.each<[string, () => Promise<Buffer>, ImageType, string]>([
    ['larger than its limit', () => jpeg(gradient(32, 32)), 'image/jpeg', 'MEDIA.SIZE_EXCEEDED'],
    [
      'of more pixels than decision 0039 allows',
      () => solid(10_000, 5_001, [0, 0, 0]).png({ compressionLevel: 9 }).toBuffer(),
      'image/png',
      'MEDIA.SIZE_EXCEEDED',
    ],
    ['a GIF', () => gradient(16, 16).gif().toBuffer(), 'image/png', 'MEDIA.UNSUPPORTED_FORMAT'],
    ['an AVIF', () => gradient(16, 16).avif().toBuffer(), 'image/heic', 'MEDIA.UNSUPPORTED_FORMAT'],
    ['an animated WebP', animatedWebp, 'image/webp', 'MEDIA.UNSUPPORTED_FORMAT'],
    [
      'an APNG',
      async () => apng(await png(gradient(16, 16))),
      'image/png',
      'MEDIA.UNSUPPORTED_FORMAT',
    ],
    [
      'a HEIC sequence',
      () => Promise.resolve(heic('sequence')),
      'image/heic',
      'MEDIA.UNSUPPORTED_FORMAT',
    ],
    [
      'a PNG called a JPEG',
      () => png(gradient(16, 16)),
      'image/jpeg',
      'MEDIA.CONTENT_TYPE_MISMATCH',
    ],
    [
      'a HEIC called a WebP',
      () => Promise.resolve(heic('plain')),
      'image/webp',
      'MEDIA.CONTENT_TYPE_MISMATCH',
    ],
    [
      'a truncated JPEG',
      async () => (await jpeg(gradient(64, 64))).subarray(0, 300),
      'image/jpeg',
      'MEDIA.CORRUPT_FILE',
    ],
    [
      'a truncated PNG',
      async () => (await png(gradient(64, 64))).subarray(0, 200),
      'image/png',
      'MEDIA.CORRUPT_FILE',
    ],
    [
      'a truncated HEIC',
      () => Promise.resolve(heic('plain').subarray(0, 700)),
      'image/heic',
      'MEDIA.CORRUPT_FILE',
    ],
  ])(
    'is refused when it is %s',
    async (_name, make, declared, code) => {
      const file = await make();
      const limit =
        code === 'MEDIA.SIZE_EXCEEDED' && file.length < 1000 ? file.length - 1 : 20 * MiB;
      await expect(pipeline.sanitise(file, declared, limit)).resolves.toEqual({
        kind: 'refused',
        code,
      });
    },
    60_000,
  );

  it('is refused, never published "mostly stripped", when the master keeps any metadata', async () => {
    const leaky: MasterEncoder = async (pixels, type) => {
      const { bytes } = await encodeMaster(pixels, type);
      return {
        bytes:
          type === 'image/jpeg' ? withJpegSegment(bytes, 0xfe, Buffer.from('left behind')) : bytes,
      };
    };
    await expect(
      images(leaky).sanitise(await jpeg(gradient(16, 16)), 'image/jpeg', MiB),
    ).resolves.toEqual({
      kind: 'refused',
      code: 'MEDIA.METADATA_NOT_REMOVABLE',
    });
  });
});

describe('the variants', () => {
  const v1 = [
    { profile: 'card', long_edge_px: 640 },
    { profile: 'detail', long_edge_px: 1280 },
    { profile: 'thumb', long_edge_px: 240 },
    { profile: 'tiny', long_edge_px: 96 },
    { profile: 'zoom', long_edge_px: 2048 },
  ];

  it('are every profile in three formats, at its long edge, clean', async () => {
    const { master } = await clean(await jpeg(gradient(3000, 2000)), 'image/jpeg');
    const made = await pipeline.variants(master.bytes, v1);
    expect(
      made.map(({ profile, format, width, height }) => [profile, format, width, height]),
    ).toEqual(
      v1.flatMap(({ profile, long_edge_px: edge }) =>
        ['avif', 'webp', 'jpeg'].map((format) => [
          profile,
          format,
          edge,
          Math.round((edge * 2) / 3),
        ]),
      ),
    );
    for (const { format, bytes, width, height } of made) {
      expect(leftovers(bytes, `image/${format}`)).toEqual([]);
      expect(await sharp(bytes).metadata()).toMatchObject({
        format: format === 'avif' ? 'heif' : format,
        width,
        height,
      });
    }
  }, 60_000);

  it('are never larger than the master', async () => {
    const { master } = await clean(await jpeg(gradient(500, 300)), 'image/jpeg');
    const made = await pipeline.variants(master.bytes, v1);
    const zoom = made.filter(({ profile }) => profile === 'zoom');
    expect(zoom.map(({ width, height }) => [width, height])).toEqual([
      [500, 300],
      [500, 300],
      [500, 300],
    ]);
  });

  it('are refused, all of them, when one keeps any metadata', async () => {
    const { master } = await clean(await jpeg(gradient(200, 100)), 'image/jpeg');
    const leaky: VariantEncoder = async (pixels, format) => {
      const bytes = await encodeVariant(pixels, format);
      return format === 'jpeg' ? withJpegSegment(bytes, 0xe1, Buffer.from('Exif\0\0')) : bytes;
    };
    await expect(images(encodeMaster, leaky).variants(master.bytes, v1)).rejects.toMatchObject({
      code: 'MEDIA.VARIANT_NOT_CLEAN',
    });
  });

  it('keep transparency where the format can, and put white behind it where it cannot', async () => {
    const { master } = await clean(await png(solid(32, 32, [200, 30, 30, 0])), 'image/png');
    const made = await pipeline.variants(master.bytes, [{ profile: 'tiny', long_edge_px: 96 }]);
    for (const { format, bytes } of made) {
      const { hasAlpha } = await sharp(bytes).metadata();
      expect([format, hasAlpha]).toEqual([format, format !== 'jpeg']);
    }
    const jpegVariant = made.find(({ format }) => format === 'jpeg');
    expect(near(await firstPixel(jpegVariant?.bytes ?? Buffer.alloc(0)), [255, 255, 255], 2)).toBe(
      true,
    );
  });
});

describe('decision 0039', () => {
  it('makes the master a JPEG at 95 with full colour detail, and the variants at 50, 80 and 80', async () => {
    const source = await jpeg(gradient(300, 200));
    const { master } = await clean(source, 'image/jpeg');
    const { data, info } = await sharp(source).raw().toBuffer({ resolveWithObject: true });
    const raw = { raw: { width: info.width, height: info.height, channels: info.channels } };
    const reference = await sharp(data, raw)
      .jpeg({ quality: 95, chromaSubsampling: '4:4:4' })
      .toBuffer();
    expect((await sharp(master.bytes).metadata()).chromaSubsampling).toBe('4:4:4');
    expect(master.bytes.equals(reference)).toBe(true);
    const [avif, webpVariant, jpegVariant] = await pipeline.variants(master.bytes, [
      { profile: 'thumb', long_edge_px: 240 },
    ]);
    const resized = await sharp(master.bytes)
      .resize({ width: 240, height: 240, fit: 'inside' })
      .raw()
      .toBuffer({ resolveWithObject: true });
    const from = () =>
      sharp(resized.data, {
        raw: {
          width: resized.info.width,
          height: resized.info.height,
          channels: resized.info.channels,
        },
      });
    expect(avif?.bytes.equals(await from().avif({ quality: 50 }).toBuffer())).toBe(true);
    expect(webpVariant?.bytes.equals(await from().webp({ quality: 80 }).toBuffer())).toBe(true);
    expect(jpegVariant?.bytes.equals(await from().jpeg({ quality: 80 }).toBuffer())).toBe(true);
  });
});

it('names what stripped them', () => {
  expect(pipeline.stripperVersion).toMatch(
    /^pixels\.v1 sharp-0\.35\.6 vips-8\.18\.\d+ libheif-1\.23\.\d+$/,
  );
});
