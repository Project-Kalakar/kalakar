# HEIC test fixtures

Synthetic pictures only: gradients and flat colours, and one invented location (0° 1′ N, 0° 1′ E, in
the sea). Nothing here was taken with a camera.

No HEVC encoder is installed on the laptop or in CI, so the files are committed. They were made on
4 December 2026 with `heif-enc` from libheif 1.23.6 and x265, in a throwaway Debian trixie container:

```
pnpm --filter @kalakar/svc-media exec node tests/fixtures/heic/sources.ts D:/Kalakar-temp/heic-sources
bash services/media/tests/fixtures/heic/make.sh D:/Kalakar-temp/heic-sources
```

| File | What it is |
|---|---|
| `gps.heic` | 96×64 gradient whose EXIF carries the invented coordinates |
| `plain.heic` | the same gradient, no EXIF |
| `p3-icc.heic` | 32×32 sRGB (200, 100, 50) stored in Display P3, with the ICC profile |
| `p3-nclx.heic` | the same stored values, with Display P3 given as nclx primaries 12 |
| `alpha.heic` | 32×32, left half opaque red, right half transparent |
| `two.heic` | two pictures: the primary red, the other green |
| `sequence.heic` | an image sequence (brand `hevc`) |
| `rotated.heic` | `plain` turned a quarter clockwise, 64×96 |
