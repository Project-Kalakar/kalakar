/** A refusal of Artisan's, with the code the console turns into words for the person. */
export class ArtisanError extends Error {
  override readonly name = 'ArtisanError';
  constructor(readonly code: `ARTISAN.${string}`) {
    super(code);
  }
}
