/** A refusal of Piece's, with the code the console turns into words for the person. */
export class PieceError extends Error {
  override readonly name = 'PieceError';
  constructor(readonly code: `PIECE.${string}`) {
    super(code);
  }
}
