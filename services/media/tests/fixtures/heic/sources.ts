// Writes the synthetic pictures the HEIC fixtures are made from (see README.md in this folder).
// Run: pnpm exec node services/media/tests/fixtures/heic/sources.ts <empty folder>
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';

const folder = process.argv[2];
if (folder === undefined) throw new Error('Name an empty folder to write into');
mkdirSync(folder, { recursive: true });

const rgb = (width: number, height: number, at: (x: number, y: number) => number[]) => {
  const pixels = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) pixels.set(at(x, y), (y * width + x) * 3);
  return sharp(pixels, { raw: { width, height, channels: 3 } });
};
const gradient = () =>
  rgb(96, 64, (x, y) => [Math.round((x * 255) / 95), Math.round((y * 255) / 63), 128]);
const solid = (colour: number[]) => rgb(32, 32, () => colour);

/** EXIF with a GPS block: latitude 0° 1′ N, longitude 0° 1′ E. Invented, and nowhere in particular. */
function exifWithCoordinates(): Buffer {
  const tiff = Buffer.alloc(128);
  tiff.write('II', 0, 'latin1');
  tiff.writeUInt16LE(42, 2);
  tiff.writeUInt32LE(8, 4);
  tiff.writeUInt16LE(1, 8); // IFD0: one entry, the GPS pointer
  tiff.writeUInt16LE(0x8825, 10);
  tiff.writeUInt16LE(4, 12);
  tiff.writeUInt32LE(1, 14);
  tiff.writeUInt32LE(26, 18);
  tiff.writeUInt32LE(0, 22);
  tiff.writeUInt16LE(4, 26); // GPS IFD: four entries
  const entry = (i: number, tag: number, type: number, count: number, value: string | number) => {
    const at = 28 + i * 12;
    tiff.writeUInt16LE(tag, at);
    tiff.writeUInt16LE(type, at + 2);
    tiff.writeUInt32LE(count, at + 4);
    if (typeof value === 'string') tiff.write(value, at + 8, 'latin1');
    else tiff.writeUInt32LE(value, at + 8);
  };
  const data = 80;
  entry(0, 1, 2, 2, 'N\0');
  entry(1, 2, 5, 3, data);
  entry(2, 3, 2, 2, 'E\0');
  entry(3, 4, 5, 3, data + 24);
  [0, 1, 1, 1, 0, 1, 0, 1, 1, 1, 0, 1].forEach((v, i) => tiff.writeUInt32LE(v, data + i * 4));
  return Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff.subarray(0, data + 48)]);
}

const jpeg = await gradient().jpeg({ quality: 95 }).toBuffer();
const exif = exifWithCoordinates();
const marker = Buffer.alloc(4);
marker.writeUInt16BE(0xffe1, 0);
marker.writeUInt16BE(exif.length + 2, 2);
const write = (name: string, bytes: Buffer) => {
  writeFileSync(join(folder, name), bytes);
};
write('gps.jpg', Buffer.concat([jpeg.subarray(0, 2), marker, exif, jpeg.subarray(2)]));
write('plain.png', await gradient().png().toBuffer());
// sRGB (200, 100, 50) stored in Display P3, with its profile; and the same stored values, untagged.
write('p3.png', await solid([200, 100, 50]).withIccProfile('p3').png().toBuffer());
const stored = await sharp(join(folder, 'p3.png')).keepIccProfile().raw().toBuffer();
write(
  'p3-values.png',
  await solid([...stored.subarray(0, 3)])
    .png()
    .toBuffer(),
);
const alpha = Buffer.alloc(32 * 32 * 4);
for (let i = 0; i < 32 * 32; i++) alpha.set(i % 32 < 16 ? [220, 30, 30, 255] : [0, 0, 0, 0], i * 4);
write(
  'alpha.png',
  await sharp(alpha, { raw: { width: 32, height: 32, channels: 4 } })
    .png()
    .toBuffer(),
);
write('red.png', await solid([220, 30, 30]).png().toBuffer());
write('green.png', await solid([30, 200, 30]).png().toBuffer());
write('frame1.png', await solid([220, 30, 30]).png().toBuffer());
write('frame2.png', await solid([30, 30, 220]).png().toBuffer());
process.stdout.write(`written to ${folder}\n`);
