# 0038 · Image libraries: sharp, and libheif-js for HEIC

- **Date:** 4 December 2026
- **Decided by:** the founder
- **Asked for:** task 1.32 (session 10)

## Question

Media must decode the four formats decision 0031 accepts (JPEG, PNG, HEIC, WebP) and write AVIF,
WebP and JPEG. Both were tested before asking, on Windows and in the host's Node 26 trixie image:

- **sharp 0.35.6** (Apache-2.0; its bundled libvips 8.18.8 is LGPL-3.0-or-later) reads JPEG, PNG and
  WebP and writes all three outputs. Its bundled libheif has an AV1 codec but no HEVC decoder, which
  it leaves out for patent reasons, so it reads a HEIC's header but not its pixels ("HEVC … not
  built in").
- **libheif-js 1.23.5** (LGPL-3.0) is libheif compiled to WebAssembly with libde265, the HEVC
  decoder. It decoded a synthetic HEIC correctly, in 135 ms on Linux.

Neither has an install script, so `allowBuilds` is unchanged. Which should be added?

## Answer

**Both.** sharp does everything. libheif-js decodes HEIC pixels only, and sharp then handles them like
any other picture.

## Consequences

- Both are pinned exactly, and both were over a day old when added (decision 0003). sharp adds its
  prebuilt binaries for each platform as optional packages: on Windows `@img/sharp-win32-x64`, in
  the host image and on GitHub `@img/sharp-linux-x64` with `@img/sharp-libvips-linux-x64`.
- Both libraries are LGPL code that runs on Kalakar's own server and is not distributed.
  **Whether decoding HEVC needs a patent licence is a question for counsel** (Open questions).
- Each HEIC is decoded in a fresh libheif instance (7–20 ms to start), so the WebAssembly memory a
  large picture takes is released afterwards.
- The HEIC test fixtures are synthetic and were made with `heif-enc` (libheif 1.23.6 with x265) in a
  throwaway Debian container: `services/media/tests/fixtures/heic/README.md`.
