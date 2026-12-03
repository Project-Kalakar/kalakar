/**
 * The images the tests run on, pinned by digest (decision 0003). A unit test checks that each is
 * the one the development server and the bootstrap scripts use.
 */
export const POSTGRES_IMAGE =
  'postgres:16.16-trixie@sha256:ce81150802644ddfac1db4da9e63be6f2a3818aa6ee98a7a28838aeea65dc37a';
export const MINIO_IMAGE =
  'cgr.dev/chainguard/minio@sha256:37919418497f2f8ac6ef5c18760fcd01d1c8f2d17d36723fae0cb2fae67d8093';
export const MONGO_IMAGE =
  'mongo:8.0@sha256:479e85ced54ffb8a40dade1dcde2da2a9ae858515b9415e9cc54bfb8f0575d01';
export const MONGO_SCHEMA_SHELL_IMAGE =
  'mongo:4.4@sha256:4be76f674fc4b27859816811b8baa3c51830eb1dbf4ca81a51e26b79edd662ef';
