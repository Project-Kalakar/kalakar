/** A refusal of the hub's, with the code the console turns into words for the person. */
export class HubError extends Error {
  override readonly name = 'HubError';
  constructor(readonly code: `HUB.${string}`) {
    super(code);
  }
}
