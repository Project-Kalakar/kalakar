import type {
  ArtisanPageContract,
  AvailabilityConfidence,
  CataloguePageContract,
  MediaPageContract,
  PiecePageContract,
  ProvenancePage,
  ProvenancePageContract,
  PublicArtisan,
  PublicCraft,
  PublicListing,
  PublicPicture,
  PublicPiece,
  PublicView,
  SearchContract,
} from '@kalakar/contracts';
import type {
  BuyerCard,
  BuyerMaker,
  BuyerPicture,
  BuyerTimelineStep,
} from '@kalakar/contracts/buyer';
import { clipOf } from './videos.js';
import { fromDisplayId, isDisplayId } from '@kalakar/ids';
import { textOf } from './text.js';

/** Every service the buyer site reads, through its public contract only. */
export interface Sources {
  readonly confidence: () => AvailabilityConfidence;
  readonly catalogue: () => CataloguePageContract;
  readonly pieces: () => PiecePageContract;
  readonly artisans: () => ArtisanPageContract;
  readonly media: () => MediaPageContract;
  readonly provenance: () => ProvenancePageContract;
  readonly search: () => SearchContract;
}

/** DM-07's public link types, as the design's timeline names them (README §8, Product). */
const STEP: Readonly<Record<string, BuyerTimelineStep['kind']>> = {
  MakingRecorded: 'wip',
  IntakeCaptured: 'hub',
  QualityCheckRecorded: 'qc',
  GiClaimRecorded: 'gi',
  MakerIdentityWithheld: 'withheld',
  DispatchedToBuyer: 'dispatched',
};

const rupees = (minor: string | null): number | null => {
  if (minor === null || !/^\d+$/.test(minor)) return null;
  return Number(BigInt(minor) / 100n);
};

export const pictureOf = (picture: PublicPicture): BuyerPicture => ({
  asset: picture.asset,
  variants: picture.variants.map(({ profile, width, height }) => ({ profile, width, height })),
});

/** What one request has read, so a page asks each service once for each thing. */
export class Reader {
  readonly #sources: Sources;
  readonly view: PublicView;
  #crafts: Promise<readonly PublicCraft[]> | undefined;

  constructor(sources: Sources, view: PublicView) {
    this.#sources = sources;
    this.view = view;
  }

  get sources(): Sources {
    return this.#sources;
  }

  crafts(): Promise<readonly PublicCraft[]> {
    this.#crafts ??= this.#sources.catalogue().crafts(this.view);
    return this.#crafts;
  }

  async craftByRef(ref: string): Promise<PublicCraft | undefined> {
    return (await this.crafts()).find(({ craft }) => craft === ref);
  }

  /** Makers as pages show them: `null` for one not shown (brief, fact 2). */
  async makers(artisans: readonly string[]): Promise<Map<string, PublicArtisan>> {
    const found = await this.#sources.artisans().makers(artisans, this.view);
    return new Map(found.map((artisan) => [artisan.artisan, artisan]));
  }

  async portraits(artisans: readonly string[]): Promise<Map<string, BuyerPicture>> {
    const ids = artisans.filter((ref) => isDisplayId('artisan', ref));
    const found = await this.#sources.media().pictures(
      {
        subjectIds: ids.map((ref) => fromDisplayId('artisan', ref)),
        usages: ['artisan_portrait'],
      },
      this.view,
    );
    // The newest approved portrait of each maker.
    const out = new Map<string, BuyerPicture>();
    for (const picture of found) {
      const ref = ids.find((id) => fromDisplayId('artisan', id) === picture.subjectId);
      if (ref !== undefined) out.set(ref, pictureOf(picture));
    }
    return out;
  }

  /** A maker in full, or null when not shown: no name, story, portrait or village then. */
  async maker(artisan: PublicArtisan | undefined): Promise<BuyerMaker | null> {
    if (artisan?.maker.kind !== 'shown') return null;
    const portraits = await this.portraits([artisan.artisan]);
    return {
      artisan: artisan.artisan,
      name: artisan.maker.displayName,
      village: artisan.maker.village,
      story: textOf(artisan.maker.story),
      portrait: portraits.get(artisan.artisan) ?? null,
    };
  }

  async pieces(refs: readonly string[]): Promise<Map<string, PublicPiece>> {
    const found = await this.#sources.pieces().pieces(refs, this.view);
    return new Map(found.map((piece) => [piece.piece, piece]));
  }

  /** The approved primary photographs of some pieces, by piece, the one shown first. */
  async piecePictures(
    pieces: readonly PublicPiece[],
    usages: readonly ('piece_primary' | 'work_in_progress')[] = ['piece_primary'],
  ): Promise<Map<string, BuyerPicture[]>> {
    const found = await this.#sources
      .media()
      .pictures(
        { subjectIds: pieces.map(({ piece }) => fromDisplayId('piece', piece)), usages },
        this.view,
      );
    const out = new Map<string, BuyerPicture[]>();
    for (const piece of pieces) {
      const id = fromDisplayId('piece', piece.piece);
      const own = found.filter((picture) => picture.subjectId === id);
      own.sort(
        (a, b) => Number(b.asset === piece.primaryAsset) - Number(a.asset === piece.primaryAsset),
      );
      out.set(piece.piece, own.map(pictureOf));
    }
    return out;
  }

  /**
   * Piece cards for published listings whose pieces a buyer may see, in the order given, with sold
   * pieces last (README §8, Listings).
   */
  async cards(listings: readonly PublicListing[]): Promise<BuyerCard[]> {
    const withPiece = listings.filter(
      (listing): listing is PublicListing & { piece: string } => listing.piece !== null,
    );
    const [pieces, makers, crafts] = await Promise.all([
      this.pieces(withPiece.map(({ piece }) => piece)),
      this.makers([...new Set(withPiece.map(({ artisan }) => artisan))]),
      this.crafts(),
    ]);
    const pictures = await this.piecePictures([...pieces.values()]);
    const cards: BuyerCard[] = [];
    for (const listing of withPiece) {
      const piece = pieces.get(listing.piece);
      if (piece === undefined) continue;
      const maker = makers.get(listing.artisan);
      const craft = crafts.find(({ craft: ref }) => ref === listing.craft);
      cards.push({
        listing: listing.listing,
        slug: listing.slug,
        title: listing.title,
        craft: craft === undefined ? null : { name: craft.name, slug: craft.slug },
        maker:
          maker?.maker.kind === 'shown'
            ? {
                artisan: maker.artisan,
                name: maker.maker.displayName,
                village: maker.maker.village,
              }
            : null,
        priceRupees: rupees(piece.shopPriceMinor),
        availability: piece.availability,
        soldAt: piece.soldAt?.toISOString() ?? null,
        picture: pictures.get(piece.piece)?.[0] ?? null,
        isSample: listing.isSynthetic,
      });
    }
    return [
      ...cards.filter(({ availability }) => availability !== 'sold'),
      ...cards.filter(({ availability }) => availability === 'sold'),
    ];
  }

  async clips(
    ref: string,
    usage: 'artisan_at_work' | 'piece_video' | 'work_in_progress',
    shown: boolean,
  ) {
    const videos = this.sources.media().videos;
    const kind = usage === 'artisan_at_work' ? 'artisan' : 'piece';
    if (!videos || !this.view.includeSynthetic || !isDisplayId(kind, ref)) return {};
    const id = fromDisplayId(kind, ref);
    const rows = await videos.list(id, usage, this.view);
    const found = rows
      .filter((row) => row.subjectId === id && row.usage === usage && (shown || !row.depictsPerson))
      .map(clipOf);
    return found.length ? { videos: found } : {};
  }

  /** The public record as a timeline, with the work-in-progress pictures still shown. */
  async timeline(
    page: ProvenancePage,
    piece: PublicPiece | undefined,
    card: BuyerCard | undefined,
  ): Promise<BuyerTimelineStep[]> {
    const shown = new Set(page.making.filter(({ shown: s }) => s).map(({ asset }) => asset));
    const wip =
      shown.size === 0
        ? []
        : await this.#sources
            .media()
            .pictures(
              { subjectIds: [fromDisplayId('piece', page.piece)], usages: ['work_in_progress'] },
              this.view,
            );
    const pictures = wip.filter(({ asset }) => shown.has(asset));
    const clips =
      shown.size &&
      card &&
      piece?.piece === page.piece &&
      piece.verificationRef === page.verificationRef
        ? await this.clips(
            page.piece,
            'work_in_progress',
            page.maker.kind === 'shown' && card.maker !== null,
          )
        : {};
    let making = 0;
    return page.history.map((link): BuyerTimelineStep => {
      const kind = STEP[link.type] ?? 'other';
      const step: BuyerTimelineStep = {
        kind,
        occurredAt: link.occurredAt.toISOString(),
        pictures: [],
      };
      if (kind !== 'wip') return step;
      const cited = page.making[making];
      making += 1;
      const clip = cited?.shown
        ? clips.videos?.find((item) => item.asset === cited.asset)
        : undefined;
      if (clip) return { ...step, videos: [clip] };
      const picture = pictures.find(({ asset }) => asset === cited?.asset);
      return picture === undefined ? step : { ...step, pictures: [pictureOf(picture)] };
    });
  }
}

/** A search's makers: shown makers whose public name holds every word typed. */
export function makerMatches(makers: readonly BuyerMaker[], query: string): BuyerMaker[] {
  const words = query.toLocaleLowerCase('en-IN').split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  return makers.filter((maker) => {
    const name = maker.name.toLocaleLowerCase('en-IN');
    return words.every((word) => name.includes(word));
  });
}
