// Synthetic pictures for Media's tests. Every coordinate is invented: 0° 1′ N, 0° 1′ E, in the sea.
import { readFileSync } from 'node:fs';
import { crc32 } from 'node:zlib';
import sharp, { type Sharp } from 'sharp';

export const COORDINATES = {
  IFD3: {
    GPSLatitudeRef: 'N',
    GPSLatitude: '0/1 1/1 0/1',
    GPSLongitudeRef: 'E',
    GPSLongitude: '0/1 1/1 0/1',
  },
};

/** A gradient, so that a turned or mirrored picture can be told apart: red grows left to right. */
export function gradient(width: number, height: number): Sharp {
  const pixels = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      pixels.set(
        [
          Math.round((x * 255) / Math.max(1, width - 1)),
          Math.round((y * 255) / Math.max(1, height - 1)),
          128,
        ],
        (y * width + x) * 3,
      );
    }
  return sharp(pixels, { raw: { width, height, channels: 3 } });
}

export function solid(width: number, height: number, colour: readonly number[]): Sharp {
  const channels = colour.length as 3 | 4;
  const pixels = Buffer.alloc(width * height * channels);
  for (let i = 0; i < width * height; i++) pixels.set(colour, i * channels);
  return sharp(pixels, { raw: { width, height, channels } });
}

export const jpeg = (picture: Sharp) => picture.jpeg({ quality: 90 }).toBuffer();
export const png = (picture: Sharp) => picture.png().toBuffer();
export const webp = (picture: Sharp, lossless = false) =>
  picture.webp(lossless ? { lossless: true } : { quality: 85 }).toBuffer();

/** A picture carrying the invented coordinates in its EXIF. */
export const located = (picture: Sharp) => picture.withExif(COORDINATES);

export function heic(name: string): Buffer {
  return readFileSync(new URL(`../fixtures/heic/${name}.heic`, import.meta.url));
}

/** Two frames of a WebP meant to be played. */
export async function animatedWebp(): Promise<Buffer> {
  const frames = await Promise.all(
    [
      [200, 30, 30],
      [30, 30, 200],
    ].map((colour) => png(solid(16, 16, colour))),
  );
  return sharp(frames, { join: { animated: true } })
    .webp({ loop: 0, delay: [100, 100] })
    .toBuffer();
}

/** A JPEG with one more segment after its start: APPn, a comment, whatever the marker says. */
export function withJpegSegment(file: Buffer, marker: number, payload: Buffer): Buffer {
  const header = Buffer.alloc(4);
  header.writeUInt16BE(0xff00 | marker, 0);
  header.writeUInt16BE(payload.length + 2, 2);
  return Buffer.concat([file.subarray(0, 2), header, payload, file.subarray(2)]);
}

/** A PNG with one more chunk after its header. */
export function withPngChunk(file: Buffer, name: string, data: Buffer): Buffer {
  const chunk = Buffer.alloc(12 + data.length);
  chunk.writeUInt32BE(data.length, 0);
  chunk.write(name, 4, 'latin1');
  data.copy(chunk, 8);
  chunk.writeUInt32BE(crc32(chunk.subarray(4, 8 + data.length)), 8 + data.length);
  const afterHeader = 8 + 12 + 13;
  return Buffer.concat([file.subarray(0, afterHeader), chunk, file.subarray(afterHeader)]);
}

/** An APNG's animation control chunk: two frames, played for ever. */
export function apng(file: Buffer): Buffer {
  const control = Buffer.alloc(8);
  control.writeUInt32BE(2, 0);
  return withPngChunk(file, 'acTL', control);
}

/** A WebP with one more chunk at its end, the RIFF size put right. */
export function withWebpChunk(file: Buffer, id: string, data: Buffer): Buffer {
  const chunk = Buffer.alloc(8 + data.length + (data.length % 2));
  chunk.write(id, 0, 'latin1');
  chunk.writeUInt32LE(data.length, 4);
  data.copy(chunk, 8);
  const out = Buffer.concat([file, chunk]);
  out.writeUInt32LE(out.length - 8, 4);
  return out;
}

/** The first pixel of a decoded picture. */
export async function firstPixel(file: Buffer): Promise<number[]> {
  const data = await sharp(file).raw().toBuffer();
  return [...data.subarray(0, 3)];
}
