/**
 * A refusal of Catalogue's, with the code the console turns into words. A refusal by one of the
 * database's own rules carries the rule's name (task 1.49), which the console shows as it is.
 */
export class CatalogueError extends Error {
  override readonly name = 'CatalogueError';
  constructor(
    readonly code: `CATALOGUE.${string}`,
    readonly rules: readonly string[] = [],
  ) {
    super(rules.length === 0 ? code : `${code}: ${rules.join(', ')}`);
  }
}
