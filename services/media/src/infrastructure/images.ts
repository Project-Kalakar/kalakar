import { createHash } from 'node:crypto';
import { crc32, deflateSync } from 'node:zlib';
import sharp from 'sharp';
import { leftovers } from '../domain/clean.js';
import { MediaError } from '../domain/errors.js';
import { carriesCoordinates } from '../domain/exif.js';
import { sniff, type ImageType } from '../domain/formats.js';
import { primaryColour } from '../domain/heif.js';
import { openLibheif } from './libheif.js';

// Decision 0039. The whole picture is held in memory to be re-encoded: about 0.6 GB at the limit.
export const MAX_PIXELS = 50_000_000;
const MASTER_JPEG = { quality: 95, chromaSubsampling: '4:4:4' } as const;
// sharp's own defaults, written out so that an upgrade cannot change them unseen.
const VARIANT_QUALITY = { avif: 50, webp: 80, jpeg: 80 } as const;
export const VARIANT_FORMATS = ['avif', 'webp', 'jpeg'] as const;
export type VariantFormat = (typeof VARIANT_FORMATS)[number];
// H.273 colour primaries: 1 is BT.709 (sRGB's), 2 unspecified, 12 Display P3.
const DISPLAY_P3 = 12;

export type IntakeCode =
  | 'MEDIA.UNSUPPORTED_FORMAT'
  | 'MEDIA.CORRUPT_FILE'
  | 'MEDIA.CONTENT_TYPE_MISMATCH'
  | 'MEDIA.SIZE_EXCEEDED'
  | 'MEDIA.METADATA_NOT_REMOVABLE';

export interface Pixels {
  readonly data: Buffer;
  readonly width: number;
  readonly height: number;
  readonly channels: 3 | 4;
}

export interface Master {
  readonly bytes: Buffer;
  readonly contentType: 'image/jpeg' | 'image/png';
  readonly width: number;
  readonly height: number;
  readonly sha256: string;
}

export type Sanitised =
  | { readonly kind: 'refused'; readonly code: IntakeCode }
  | {
      readonly kind: 'clean';
      readonly master: Master;
      readonly arrivedWithLocation: boolean;
      readonly verifiedAt: Date;
    };

export interface Rendition {
  readonly profile: string;
  readonly format: VariantFormat;
  readonly bytes: Buffer;
  readonly width: number;
  readonly height: number;
}

/** Makes the master from decoded pixels. A parameter so that a test can make a leaky one. */
export type MasterEncoder = (
  pixels: Pixels,
  type: Master['contentType'],
) => Promise<{ bytes: Buffer }>;

/** Makes one variant from resized pixels. A parameter for the same reason. */
export type VariantEncoder = (pixels: Pixels, format: VariantFormat) => Promise<Buffer>;

export interface Images {
  readonly stripperVersion: string;
  /** DM-15 §07: re-encoded from pixels, then read again on its own. Never throws on a bad upload. */
  readonly sanitise: (raw: Buffer, declared: ImageType, maxBytes: number) => Promise<Sanitised>;
  /** DM-15 §08: every profile in every format, never larger than the master. */
  readonly variants: (
    master: Buffer,
    profiles: readonly { profile: string; long_edge_px: number }[],
  ) => Promise<Rendition[]>;
}

class Refused extends Error {
  constructor(readonly code: IntakeCode) {
    super(code);
  }
}

export function images(
  encode: MasterEncoder = encodeMaster,
  encodeOne: VariantEncoder = encodeVariant,
): Images {
  const stripperVersion = `pixels.v1 sharp-${sharp.versions.sharp} vips-${sharp.versions.vips} libheif-${openLibheif().heif_get_version()}`;
  return {
    stripperVersion,
    async sanitise(raw, declared, maxBytes) {
      try {
        return await sanitise(raw, declared, maxBytes, encode);
      } catch (error) {
        if (error instanceof Refused) return { kind: 'refused', code: error.code };
        throw error;
      }
    },
    variants: (master, profiles) => variants(master, profiles, encodeOne),
  };
}

async function sanitise(
  raw: Buffer,
  declared: ImageType,
  maxBytes: number,
  encode: MasterEncoder,
): Promise<Sanitised> {
  if (raw.length > maxBytes) throw new Refused('MEDIA.SIZE_EXCEEDED');
  const found = sniff(raw);
  if (found.type === null || found.animated) throw new Refused('MEDIA.UNSUPPORTED_FORMAT');
  if (found.type !== declared) throw new Refused('MEDIA.CONTENT_TYPE_MISMATCH');
  const metadata = await sharp(raw)
    .metadata()
    .catch(() => {
      throw new Refused('MEDIA.CORRUPT_FILE');
    });
  const { width, height } = metadata;
  if (found.type !== 'image/heic' && (metadata.pages ?? 1) > 1) {
    throw new Refused('MEDIA.UNSUPPORTED_FORMAT');
  }
  if (width * height > MAX_PIXELS) throw new Refused('MEDIA.SIZE_EXCEEDED');
  const arrivedWithLocation = carriesCoordinates(metadata.exif, metadata.xmp);
  const decoded =
    found.type === 'image/heic' ? await decodeHeic(raw, metadata.icc) : await decode(raw);
  const pixels = opaque(decoded) ? dropAlpha(decoded) : decoded;
  const type = found.lossless || pixels.channels === 4 ? 'image/png' : 'image/jpeg';
  const { bytes } = await encode(pixels, type);
  if (leftovers(bytes, type).length > 0) throw new Refused('MEDIA.METADATA_NOT_REMOVABLE');
  const verifiedAt = new Date();
  const check = await sharp(bytes).metadata();
  if (check.width !== pixels.width || check.height !== pixels.height) {
    throw new MediaError('MEDIA.MASTER_UNREADABLE');
  }
  return {
    kind: 'clean',
    master: {
      bytes,
      contentType: type,
      width: pixels.width,
      height: pixels.height,
      sha256: createHash('sha256').update(bytes).digest('hex'),
    },
    arrivedWithLocation,
    verifiedAt,
  };
}

/** JPEG, PNG and WebP: turned as the camera meant, in sRGB through any profile it carries, 8 bits. */
async function decode(raw: Buffer): Promise<Pixels> {
  try {
    const { data, info } = await sharp(raw, { limitInputPixels: MAX_PIXELS, failOn: 'warning' })
      .autoOrient()
      .toColourspace('srgb')
      .raw()
      .toBuffer({ resolveWithObject: true });
    return asPixels(data, info.width, info.height, info.channels);
  } catch {
    throw new Refused('MEDIA.CORRUPT_FILE');
  }
}

/**
 * HEIC (decision 0038): libheif decodes the primary picture, turned by its own transformations. A
 * fresh instance each time, so that a large picture's memory goes with it. Its pixels are in the
 * file's colour space: they are given its profile, or Display P3's, and converted to sRGB.
 */
async function decodeHeic(raw: Buffer, icc: Buffer | undefined): Promise<Pixels> {
  let colour: ReturnType<typeof primaryColour>;
  try {
    colour = primaryColour(raw);
  } catch {
    throw new Refused('MEDIA.CORRUPT_FILE');
  }
  const lib = openLibheif();
  const context = lib.heif_context_alloc();
  try {
    if (lib.heif_context_read_from_memory(context, raw).code.value !== 0) {
      throw new Refused('MEDIA.CORRUPT_FILE');
    }
    const handle = lib.heif_js_context_get_primary_image_handle(context);
    if ('message' in handle) throw new Refused('MEDIA.CORRUPT_FILE');
    try {
      const width = lib.heif_image_handle_get_width(handle);
      const height = lib.heif_image_handle_get_height(handle);
      if (width * height > MAX_PIXELS) throw new Refused('MEDIA.SIZE_EXCEEDED');
      const decoded = lib.heif_js_decode_image2(
        handle,
        lib.heif_colorspace.heif_colorspace_RGB,
        lib.heif_chroma.heif_chroma_interleaved_RGBA,
      );
      if (decoded === null || 'message' in decoded) throw new Refused('MEDIA.CORRUPT_FILE');
      try {
        const plane = decoded.channels.find(
          ({ id }) => id.value === lib.heif_channel.heif_channel_interleaved.value,
        );
        if (plane?.width !== width || plane.height !== height) {
          throw new Refused('MEDIA.CORRUPT_FILE');
        }
        const rgba = Buffer.alloc(width * height * 4);
        for (let row = 0; row < height; row++) {
          rgba.set(
            plane.data.subarray(row * plane.stride, row * plane.stride + width * 4),
            row * width * 4,
          );
        }
        const pixels = asPixels(rgba, width, height, 4);
        const keep =
          lib.heif_image_handle_has_alpha_channel(handle) !== 0 ? pixels : dropAlpha(pixels);
        return await toSrgb(keep, profileOf(colour, icc));
      } finally {
        lib.heif_image_release(decoded.image);
      }
    } finally {
      lib.heif_image_handle_release(handle);
    }
  } finally {
    lib.heif_context_free(context);
  }
}

function profileOf(
  colour: ReturnType<typeof primaryColour>,
  icc: Buffer | undefined,
): Promise<Uint8Array> | Uint8Array | null {
  if (icc !== undefined) return icc;
  if (colour?.kind === 'icc') return colour.profile;
  if (colour?.kind === 'nclx' && colour.primaries === DISPLAY_P3) return displayP3();
  return null; // sRGB, or primaries this build does not convert (BT.2020, for one): taken as sRGB
}

let p3: Promise<Uint8Array> | undefined;
/** sharp's own Display P3 profile, read once from a picture it tags. */
function displayP3(): Promise<Uint8Array> {
  p3 ??= sharp({ create: { width: 1, height: 1, channels: 3, background: '#000' } })
    .withIccProfile('p3')
    .png()
    .toBuffer()
    .then(async (png) => {
      const { icc } = await sharp(png).metadata();
      if (icc === undefined) throw new MediaError('MEDIA.NO_DISPLAY_P3');
      return icc;
    });
  return p3;
}

async function toSrgb(
  pixels: Pixels,
  profile: Promise<Uint8Array> | Uint8Array | null,
): Promise<Pixels> {
  if (profile === null) return pixels;
  const { data, width, height, channels } = pixels;
  const png = await sharp(data, { raw: { width, height, channels } })
    .png({ compressionLevel: 0 })
    .toBuffer();
  const { data: converted, info } = await sharp(withProfile(png, await profile))
    .toColourspace('srgb')
    .raw()
    .toBuffer({ resolveWithObject: true });
  return asPixels(converted, info.width, info.height, info.channels);
}

/** A PNG with an iCCP chunk after its IHDR, so that sharp converts from that profile. */
function withProfile(png: Buffer, profile: Uint8Array): Buffer {
  const afterHeader = 8 + 12 + 13;
  const body = Buffer.concat([Buffer.from('icc\0\0', 'latin1'), deflateSync(profile)]);
  const chunk = Buffer.alloc(12 + body.length);
  chunk.writeUInt32BE(body.length, 0);
  chunk.write('iCCP', 4, 'latin1');
  body.copy(chunk, 8);
  chunk.writeUInt32BE(crc32(chunk.subarray(4, 8 + body.length)), 8 + body.length);
  return Buffer.concat([png.subarray(0, afterHeader), chunk, png.subarray(afterHeader)]);
}

function asPixels(data: Buffer, width: number, height: number, channels: number): Pixels {
  if (channels !== 3 && channels !== 4) throw new Refused('MEDIA.CORRUPT_FILE');
  return { data, width, height, channels };
}

function opaque({ data, channels }: Pixels): boolean {
  if (channels === 3) return true;
  for (let i = 3; i < data.length; i += 4) if (data[i] !== 255) return false;
  return true;
}

function dropAlpha({ data, width, height, channels }: Pixels): Pixels {
  if (channels === 3) return { data, width, height, channels };
  const rgb = Buffer.alloc(width * height * 3);
  for (let i = 0, j = 0; i < data.length; i += 4, j += 3) {
    rgb[j] = data[i] ?? 0;
    rgb[j + 1] = data[i + 1] ?? 0;
    rgb[j + 2] = data[i + 2] ?? 0;
  }
  return { data: rgb, width, height, channels: 3 };
}

/** Decision 0039: JPEG at 95 with full colour detail, or PNG for a lossless or transparent upload. */
export async function encodeMaster(
  { data, width, height, channels }: Pixels,
  type: Master['contentType'],
): Promise<{ bytes: Buffer }> {
  const input = sharp(data, { raw: { width, height, channels } });
  const bytes = await (type === 'image/png' ? input.png() : input.jpeg(MASTER_JPEG)).toBuffer();
  return { bytes };
}

/** Decision 0039: sharp's defaults, written out. A JPEG has white behind any transparency. */
export function encodeVariant(
  { data, width, height, channels }: Pixels,
  format: VariantFormat,
): Promise<Buffer> {
  const from = sharp(data, { raw: { width, height, channels } });
  switch (format) {
    case 'avif':
      return from.avif({ quality: VARIANT_QUALITY.avif }).toBuffer();
    case 'webp':
      return from.webp({ quality: VARIANT_QUALITY.webp }).toBuffer();
    case 'jpeg':
      return from
        .flatten({ background: '#ffffff' })
        .jpeg({ quality: VARIANT_QUALITY.jpeg })
        .toBuffer();
  }
}

async function variants(
  master: Buffer,
  profiles: readonly { profile: string; long_edge_px: number }[],
  encode: VariantEncoder,
): Promise<Rendition[]> {
  const made: Rendition[] = [];
  for (const { profile, long_edge_px: edge } of profiles) {
    const { data, info } = await sharp(master)
      .resize({ width: edge, height: edge, fit: 'inside', withoutEnlargement: true })
      .raw()
      .toBuffer({ resolveWithObject: true });
    const pixels = asPixels(data, info.width, info.height, info.channels);
    for (const format of VARIANT_FORMATS) {
      const bytes = await encode(pixels, format);
      // A variant is what a buyer is sent: it is checked as the master was.
      if (leftovers(bytes, `image/${format}`).length > 0) {
        throw new MediaError('MEDIA.VARIANT_NOT_CLEAN');
      }
      made.push({ profile, format, bytes, width: pixels.width, height: pixels.height });
    }
  }
  return made;
}
