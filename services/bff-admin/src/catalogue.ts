import {
  CATALOGUE_DESK,
  type ContractResolver,
  type CollectionView,
  type CraftView,
  type ListingView,
  type TextView,
} from '@kalakar/contracts';
import { operation, staffCaller, type Route } from './operation.js';

// Catalogue (checklist 1.45–1.49): the console's side of SVC-05, in its wire forms.
const iso = (instant: Date): string => instant.toISOString();
const craftOut = (craft: CraftView) => ({ ...craft, createdAt: iso(craft.createdAt) });
const collectionOut = (collection: CollectionView) => ({
  ...collection,
  listings: [...collection.listings],
});
const textOut = (text: TextView) => ({ ...text, updatedAt: iso(text.updatedAt) });
const listingOut = (listing: ListingView) => ({
  ...listing,
  publishedAt: listing.publishedAt === null ? null : iso(listing.publishedAt),
});

export function catalogueRoutes(contracts: ContractResolver): Route[] {
  const desk = () => contracts.resolve(CATALOGUE_DESK);
  return [
    operation('catalogueDirectory', async (_input, _request, caller) => ({
      body: [...(await desk().directory(staffCaller(caller)))],
    })),
    operation('crafts', async (_input, _request, caller) => ({
      body: (await desk().listCrafts(staffCaller(caller))).map(craftOut),
    })),
    operation('createCraft', async (input, _request, caller) => ({
      body: craftOut(await desk().createCraft(staffCaller(caller), input)),
    })),
    operation('categories', async (_input, _request, caller) => ({
      body: [...(await desk().listCategories(staffCaller(caller)))],
    })),
    operation('createCategory', async (input, _request, caller) => ({
      body: await desk().createCategory(staffCaller(caller), input),
    })),
    operation('retireCategory', async (input, _request, caller) => ({
      body: await desk().retireCategory(staffCaller(caller), input),
    })),
    operation('changeSlug', async (input, _request, caller) => {
      await desk().changeSlug(staffCaller(caller), input);
      return { body: null };
    }),
    operation('texts', async (input, _request, caller) => ({
      body: (await desk().texts(staffCaller(caller), input)).map(textOut),
    })),
    operation('saveText', async (input, _request, caller) => ({
      body: textOut(await desk().saveText(staffCaller(caller), input)),
    })),
    operation('publishText', async (input, _request, caller) => ({
      body: textOut(await desk().publishText(staffCaller(caller), input)),
    })),
    operation('listings', async (_input, _request, caller) => ({
      body: (await desk().listListings(staffCaller(caller))).map(listingOut),
    })),
    operation('createListing', async (input, _request, caller) => ({
      body: listingOut(await desk().createListing(staffCaller(caller), input)),
    })),
    operation('publishListing', async (input, _request, caller) => ({
      body: listingOut(await desk().publishListing(staffCaller(caller), input)),
    })),
    operation('unpublishListing', async (input, _request, caller) => ({
      body: listingOut(await desk().unpublishListing(staffCaller(caller), input)),
    })),
    operation('collections', async (_input, _request, caller) => ({
      body: (await desk().listCollections(staffCaller(caller))).map(collectionOut),
    })),
    operation('createCollection', async (input, _request, caller) => ({
      body: collectionOut(await desk().createCollection(staffCaller(caller), input)),
    })),
    operation('setCollectionListings', async (input, _request, caller) => ({
      body: collectionOut(await desk().setCollectionListings(staffCaller(caller), input)),
    })),
    operation('publishCollection', async (input, _request, caller) => ({
      body: collectionOut(await desk().publishCollection(staffCaller(caller), input)),
    })),
    operation('unpublishCollection', async (input, _request, caller) => ({
      body: collectionOut(await desk().unpublishCollection(staffCaller(caller), input)),
    })),
    operation('catalogueCodes', async (_input, _request, caller) => {
      const codes = await desk().codes(staffCaller(caller));
      return {
        body: {
          listing: [...codes.listing],
          category: [...codes.category],
          collection: [...codes.collection],
          synthetic: codes.synthetic,
        },
      };
    }),
  ];
}
