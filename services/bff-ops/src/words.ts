import { CATALOGUE_PAGE, type ContractResolver } from '@kalakar/contracts';

/** The shop's words for crafts and pieces. Where Catalogue is off there are none, and IDs do. */
export interface Words {
  readonly craft: (craft: string) => string | null;
  readonly title: (piece: string) => string | null;
}

export async function shopWords(
  contracts: ContractResolver,
  includeSynthetic: boolean,
): Promise<Words> {
  let catalogue;
  try {
    catalogue = contracts.resolve(CATALOGUE_PAGE);
  } catch {
    return { craft: () => null, title: () => null };
  }
  const view = { includeSynthetic };
  const [crafts, listings] = await Promise.all([
    catalogue.crafts(view),
    catalogue.listings({ limit: 1000 }, view),
  ]);
  const names = new Map(crafts.map(({ craft, name }) => [craft, name]));
  const titles = new Map(
    listings.flatMap(({ piece, title }) => (piece === null ? [] : [[piece, title]])),
  );
  return {
    craft: (craft) => names.get(craft) ?? null,
    title: (piece) => titles.get(piece) ?? null,
  };
}
