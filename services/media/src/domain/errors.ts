export class MediaError extends Error {
  override readonly name = 'MediaError';
  constructor(readonly code: `MEDIA.${string}`) {
    super(code);
  }
}
