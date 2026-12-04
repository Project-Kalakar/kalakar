import { createRequire } from 'node:module';

// The part of libheif-js 1.23.5 (decision 0038) that Media calls. The package ships no types for its
// WebAssembly bundle; these follow its libheif-wasm/libheif.d.ts and what the calls return.
interface EnumValue {
  readonly value: number;
}
interface HeifError {
  readonly code: EnumValue;
  readonly subcode: EnumValue;
  readonly message: string;
}
interface Context {
  readonly __context: never;
}
interface Handle {
  readonly __handle: never;
}
interface Plane {
  readonly id: EnumValue;
  readonly width: number;
  readonly height: number;
  readonly stride: number;
  readonly data: Uint8Array;
}
interface Decoded {
  readonly image: object;
  readonly channels: readonly Plane[];
}
export interface Libheif {
  heif_get_version(): string;
  heif_context_alloc(): Context;
  heif_context_free(context: Context): void;
  heif_context_read_from_memory(context: Context, data: Uint8Array): HeifError;
  heif_js_context_get_primary_image_handle(context: Context): Handle | HeifError;
  heif_image_handle_get_width(handle: Handle): number;
  heif_image_handle_get_height(handle: Handle): number;
  heif_image_handle_has_alpha_channel(handle: Handle): number;
  heif_image_handle_release(handle: Handle): void;
  heif_js_decode_image2(
    handle: Handle,
    colorspace: EnumValue,
    chroma: EnumValue,
  ): Decoded | HeifError | null;
  heif_image_release(image: object): void;
  readonly heif_colorspace: { readonly heif_colorspace_RGB: EnumValue };
  readonly heif_chroma: { readonly heif_chroma_interleaved_RGBA: EnumValue };
  readonly heif_channel: { readonly heif_channel_interleaved: EnumValue };
}

/** A fresh libheif, with its own memory: the bundle is a factory, and nothing is shared. */
export const openLibheif = createRequire(import.meta.url)(
  'libheif-js/libheif-wasm/libheif-bundle.js',
) as () => Libheif;
