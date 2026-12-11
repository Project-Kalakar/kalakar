/** A refusal of Provenance's, with the code the console turns into words for the person. */
export class ProvenanceError extends Error {
  override readonly name = 'ProvenanceError';
  constructor(readonly code: `PROVENANCE.${string}`) {
    super(code);
  }
}
