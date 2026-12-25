# 0151 · Remove encoder labels from generated movies

25 December 2026 · Codex · **To be confirmed** · 0146, 0147, 0148

CI 179 reached the Media integration tests on retry. Ubuntu 24.04
FFmpeg 6.1.1 wrote a compressor label after stream metadata had been
cleared. The worker correctly refused those bytes. Windows FFmpeg 9.0.2
had produced no label.

For the master and both renditions, copy the encoded packets once into
a fresh MP4 with metadata and chapters cleared. Keep every encoded track
during this copy so an unexpected stream is still visible to the verifier.
Bound both files and use fixed local names under the private workspace.
Retain the existing limits, external reference restrictions, timeouts,
strict probe checks, box inspection, duration and audio checks. Only the
verified final bytes can leave the workspace. Use the verified HD output
for the poster. Clean up both intermediates and final files on either
outcome. If cleanup fails, preserve the error.

This adds one short-lived process per generated movie file and increases
temporary disk requirements. Measure processing time and peak space on
the target host before activation. This is still isolated test work.
Do not add an encoder exception or relax a metadata check.
