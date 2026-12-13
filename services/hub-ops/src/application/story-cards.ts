import {
  verifyPath,
  type HubContract,
  type PublicCraft,
  type PublicListing,
} from '@kalakar/contracts';
import { HubError } from '../domain/errors.js';
import { storyCardPdf } from '../infrastructure/story-card.js';
import type { HubDeps } from './deps.js';
import { desk } from './shared.js';

/**
 * The story card (task 2.13, the Startup Plan's card in every parcel). It is made when it is printed
 * and never kept: the maker may take their words back, and the next card then says nothing of them.
 */
export function storyCards(deps: HubDeps): Pick<HubContract, 'storyCard'> {
  const { pieceFor, view } = desk(deps);

  /** What the shop would say of the craft and the piece; nothing where Catalogue is off. */
  const published = async (
    craft: string,
    piece: string,
    includeSynthetic: boolean,
  ): Promise<readonly [PublicCraft | undefined, PublicListing | undefined]> => {
    let catalogue;
    try {
      catalogue = deps.catalogue();
    } catch {
      return [undefined, undefined];
    }
    const [crafts, listings] = await Promise.all([
      catalogue.crafts({ includeSynthetic }),
      catalogue.listings({ piece, limit: 1 }, { includeSynthetic }),
    ]);
    return [crafts.find((one) => one.craft === craft), listings[0]];
  };

  return {
    async storyCard(caller, ref) {
      const { piece, pieceId } = await pieceFor(caller, ref, 'hub.pack');
      // It goes in a box, and only a piece that passed is boxed.
      const { next } = await view(pieceId);
      if (next === 'inspect' || next === 'rework') throw new HubError('HUB.NOT_PASSED');
      const reference = piece.verificationRef;
      if (reference === null) throw new HubError('HUB.NO_REFERENCE_YET');
      const certificate = await deps.provenance().verify(reference);
      if (certificate?.piece !== ref) throw new HubError('HUB.NO_REFERENCE_YET');
      const [craft, listing] = await published(piece.craft, ref, piece.isSynthetic);
      const { maker } = certificate;
      const card = {
        title: listing?.title ?? null,
        craft: craft === undefined ? null : { name: craft.name, about: craft.summary },
        maker:
          maker.kind === 'shown'
            ? { name: maker.displayName, village: maker.village, story: maker.story }
            : null,
        care: craft?.careMd ?? null,
        reference,
        certificate: deps.siteUrl === null ? null : deps.siteUrl + verifyPath(reference),
        sample: piece.isSynthetic,
      };
      return {
        pdf: await (deps.draw ?? storyCardPdf)(card),
        reference,
        missing: [
          ...(card.title === null ? (['title'] as const) : []),
          ...(card.maker === null ? (['maker'] as const) : []),
          ...(card.craft === null ? (['craft'] as const) : []),
          ...(card.care === null ? (['care'] as const) : []),
          ...(card.certificate === null ? (['certificate_address'] as const) : []),
        ],
      };
    },
  };
}
