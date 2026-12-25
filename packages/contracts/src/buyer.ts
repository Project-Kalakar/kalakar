import { z } from 'zod';

/**
 * The buyer site's BFF (task 1.52 onward): what the public pages read, checked on the way out.
 * Every read is public: a buyer browses without an account (brief, fact 10). Nothing here names a
 * person except a maker's consented public fields (brief, facts 1 and 2).
 */
export const BUYER_PREFIX = '/api/buyer';

/** 0114. The exact placeholder shown, never a published consent notice. */
export const GIFTING_NOTICE = 'I agree to Kalakar using these details to reply to this enquiry.';
export const GIFTING_OCCASIONS = [
  'Diwali',
  'Year-end thank-you',
  'Client gift',
  'Employee milestone',
  'Event or offsite',
  'Something else',
] as const;
export const giftingInput = z.strictObject({
  nonce: z.uuidv4(),
  company: z.string().trim().min(1).max(256),
  name: z.string().trim().min(1).max(256),
  email: z
    .string()
    .trim()
    .max(254)
    .regex(/^[A-Za-z0-9._+-]{1,64}@example\.test$/i),
  phone: z
    .string()
    .max(32)
    .regex(/^(?:[ -]*(?:\+?91[ -]*)?[6-9](?:[ -]*\d){9}[ -]*)?$/),
  occasion: z.enum(GIFTING_OCCASIONS),
  count: z.int().min(1).max(99999),
  date: z.iso.date(),
  message: z.string().trim().max(1024),
  notice: z.literal(GIFTING_NOTICE),
  consent: z.literal(true),
});
export type GiftingInput = z.infer<typeof giftingInput>;
export const giftingReceipt = z.strictObject({
  reference: z.string().regex(/^req_[0-7][0-9A-HJKMNP-TV-Z]{25}$/),
});

/** The buyer site's cookies (decision 0091): the access token for every route, the refresh token for
 * the auth routes only, and the ten minutes at Google. */
export const BUYER_ACCESS_COOKIE = 'klk_buyer_access';
export const BUYER_REFRESH_COOKIE = 'klk_buyer_refresh';
export const BUYER_GOOGLE_COOKIE = 'klk_buyer_google';

/** Why a sign-in came back to the sign-in page, in the page's own words (`?problem=`). */
export const BUYER_SIGN_IN_PROBLEMS = [
  'cancelled',
  'expired',
  'refused',
  'unavailable',
  'unverified',
  'not-a-buyer',
  'other-google',
  'off',
] as const;
export type BuyerSignInProblem = (typeof BUYER_SIGN_IN_PROBLEMS)[number];

/** `GET /session`: the signed-in buyer. A 401 means signed out. */
export const buyerSession = z.strictObject({
  signedIn: z.literal(true),
  userRef: z.string().regex(/^user_[0-7][0-9A-HJKMNP-TV-Z]{25}$/),
  sessionExpiresAt: z.iso.datetime(),
});

/**
 * `GET /account`: the signed-in buyer's own name and address, read as their own (decision 0101).
 * Each is null where there is none, or the vault will not give it back.
 */
export const buyerAccount = z.strictObject({
  name: z.string().nullable(),
  email: z.string().nullable(),
});

const slug = z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/);
const instant = z.iso.datetime();
const displayOf = (prefix: string) =>
  z.string().regex(new RegExp(`^${prefix}_[0-7][0-9A-HJKMNP-TV-Z]{25}$`));

/** Paragraphs and list items from the catalogue's Markdown: no HTML ever reaches a page. */
export const buyerText = z.strictObject({
  paragraphs: z.array(z.string()),
  items: z.array(z.string()),
});

/** A picture by its public copies: the site picks the profile that fits. */
export const buyerPicture = z.strictObject({
  asset: displayOf('asset'),
  variants: z.array(
    z.strictObject({
      profile: z.string(),
      width: z.int().positive(),
      height: z.int().positive(),
    }),
  ),
});

/** A maker as a page may show them, or `null` for "Maker not shown". */
export const buyerMaker = z.strictObject({
  artisan: displayOf('artisan'),
  name: z.string(),
  village: z.string().nullable(),
  story: buyerText,
  portrait: buyerPicture.nullable(),
});

export const buyerAvailability = z.enum(['available', 'reserved', 'sold']);

/** One piece in a grid or a rail (the design's Piece Card). */
export const buyerCard = z.strictObject({
  listing: displayOf('listing'),
  slug,
  title: z.string(),
  craft: z.strictObject({ name: z.string(), slug }).nullable(),
  /** Null: the maker is not shown. */
  maker: z
    .strictObject({
      artisan: displayOf('artisan'),
      name: z.string(),
      village: z.string().nullable(),
    })
    .nullable(),
  /** Whole rupees. */
  priceRupees: z.int().nonnegative().nullable(),
  availability: buyerAvailability,
  soldAt: instant.nullable(),
  picture: buyerPicture.nullable(),
  isSample: z.boolean(),
});

export const buyerNav = z.strictObject({
  crafts: z.array(z.strictObject({ name: z.string(), slug })),
  collections: z.array(z.strictObject({ title: z.string(), line: z.string().nullable(), slug })),
  categories: z.array(z.strictObject({ name: z.string(), slug })),
});

export const buyerHome = z.strictObject({
  hero: buyerCard.nullable(),
  walk: z.array(buyerCard),
  newest: z.array(buyerCard),
  archive: z.array(buyerCard),
  feature: buyerMaker.nullable(),
  craftStory: z
    .strictObject({
      name: z.string(),
      slug,
      line: z.string().nullable(),
      picture: buyerPicture.nullable(),
    })
    .nullable(),
  collectionStory: z
    .strictObject({
      title: z.string(),
      slug,
      line: z.string().nullable(),
      picture: buyerPicture.nullable(),
    })
    .nullable(),
  crafts: z.array(z.strictObject({ name: z.string(), slug })),
  sampleCode: z.string().nullable(),
});

export const buyerGi = z.strictObject({
  giName: z.string(),
  registrationNumber: z.string(),
  protectedScope: z.string(),
  registeredProprietor: z.string(),
  territory: z.string(),
  status: z.enum(['registered', 'lapsed', 'removed']),
  validUntil: z.iso.date(),
});

export const buyerCraftPage = z.strictObject({
  craft: displayOf('craft'),
  slug,
  name: z.string(),
  summary: z.string().nullable(),
  history: buyerText,
  technique: buyerText,
  genuine: buyerText,
  giContext: buyerText,
  care: buyerText,
  gi: z.array(buyerGi),
  pieces: z.array(buyerCard),
  makers: z.array(buyerMaker),
  isSample: z.boolean(),
});

export const buyerCraftSummary = z.strictObject({
  name: z.string(),
  slug,
  summary: z.string().nullable(),
  pieces: z.int().nonnegative(),
});

export const buyerListingPage = z.strictObject({
  kind: z.enum(['category', 'collection', 'search', 'archive']),
  title: z.string(),
  line: z.string().nullable(),
  slug: slug.nullable(),
  pieces: z.array(buyerCard),
  makers: z.array(buyerMaker),
  /** For search: the filters a buyer may pick, from what was found. */
  filters: z.strictObject({
    crafts: z.array(z.strictObject({ name: z.string(), slug })),
    categories: z.array(z.strictObject({ name: z.string(), slug })),
    makers: z.array(z.strictObject({ artisan: displayOf('artisan'), name: z.string() })),
  }),
});

export const buyerVideo = z.strictObject({
  asset: displayOf('asset'),
  width: z.int().positive(),
  height: z.int().positive(),
  durationMs: z.int().positive(),
  hasAudio: z.boolean(),
});
export type BuyerVideo = z.infer<typeof buyerVideo>;
const pageVideos = z.array(buyerVideo).max(50).optional();
export const buyerTimelineStep = z.strictObject({
  kind: z.enum(['created', 'wip', 'hub', 'qc', 'gi', 'withheld', 'dispatched', 'other']),
  occurredAt: instant,
  pictures: z.array(buyerPicture),
  videos: pageVideos,
});

export const buyerPiecePage = z.strictObject({
  availabilityConfidence: z.enum(['high', 'moderate', 'low', 'lapsed']).nullable(),
  card: buyerCard,
  description: buyerText,
  category: z.strictObject({ name: z.string(), slug }).nullable(),
  sizeMm: z.strictObject({ length: z.int(), width: z.int(), height: z.int() }).nullable(),
  weightG: z.int().nullable(),
  heldAt: z.enum(['hub', 'maker']),
  verificationRef: z.string().nullable(),
  pictures: z.array(buyerPicture),
  videos: pageVideos,
  maker: buyerMaker.nullable(),
  timeline: z.array(buyerTimelineStep),
  care: buyerText,
  gi: z.array(z.strictObject({ giName: z.string() })),
  byMaker: z.array(buyerCard),
  inCraft: z.array(buyerCard),
});

export const buyerMakerPage = z.strictObject({
  videos: pageVideos,
  artisan: displayOf('artisan'),
  maker: buyerMaker.nullable(),
  crafts: z.array(z.strictObject({ name: z.string(), slug })),
  available: z.array(buyerCard),
  sold: z.array(buyerCard),
});

export const buyerVerifyResult = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('mistyped') }),
  z.strictObject({ kind: z.literal('not_found') }),
  z.strictObject({
    kind: z.literal('found'),
    verificationRef: z.string(),
    card: buyerCard.nullable(),
    craft: z.strictObject({ name: z.string(), slug }).nullable(),
    maker: buyerMaker.nullable(),
    makerWithheld: z.boolean(),
    sizeMm: z.strictObject({ length: z.int(), width: z.int(), height: z.int() }).nullable(),
    /** Where the piece is now; null when no buyer may see it. */
    heldAt: z.enum(['hub', 'maker']).nullable(),
    weightG: z.int().nullable(),
    timeline: z.array(buyerTimelineStep),
    gi: z.array(z.strictObject({ giName: z.string() })),
  }),
]);

/** A page found under an old address answers with where it lives now (DM-10 §05). */
export const buyerMoved = z.strictObject({ moved: slug });

export type BuyerText = z.infer<typeof buyerText>;
export type BuyerPicture = z.infer<typeof buyerPicture>;
export type BuyerMaker = z.infer<typeof buyerMaker>;
export type BuyerCard = z.infer<typeof buyerCard>;
export type BuyerNav = z.infer<typeof buyerNav>;
export type BuyerHome = z.infer<typeof buyerHome>;
export type BuyerGi = z.infer<typeof buyerGi>;
export type BuyerCraftPage = z.infer<typeof buyerCraftPage>;
export type BuyerCraftSummary = z.infer<typeof buyerCraftSummary>;
export type BuyerListingPage = z.infer<typeof buyerListingPage>;
export type BuyerTimelineStep = z.infer<typeof buyerTimelineStep>;
export type BuyerPiecePage = z.infer<typeof buyerPiecePage>;
export type BuyerMakerPage = z.infer<typeof buyerMakerPage>;
export type BuyerVerifyResult = z.infer<typeof buyerVerifyResult>;
export type BuyerMoved = z.infer<typeof buyerMoved>;

/**
 * Every read the site makes: a GET under `/api/buyer`, its query, and what it answers. A page
 * read answers 404 when there is no such page, and `buyerMoved` when the address changed.
 */
export const buyerOperations = {
  giftingMode: {
    path: '/gifting-mode',
    query: z.strictObject({}),
    output: z.strictObject({ sample: z.boolean() }),
  },
  nav: { path: '/nav', query: z.strictObject({}), output: buyerNav },
  home: { path: '/home', query: z.strictObject({}), output: buyerHome },
  crafts: { path: '/crafts', query: z.strictObject({}), output: z.array(buyerCraftSummary) },
  craft: { path: '/craft', query: z.strictObject({ slug }), output: buyerCraftPage },
  category: { path: '/category', query: z.strictObject({ slug }), output: buyerListingPage },
  collection: { path: '/collection', query: z.strictObject({ slug }), output: buyerListingPage },
  search: {
    path: '/search',
    query: z.strictObject({
      q: z.string().max(200).optional(),
      craft: slug.optional(),
      category: slug.optional(),
      maker: displayOf('artisan').optional(),
    }),
    output: buyerListingPage,
  },
  foundAHome: { path: '/found-a-home', query: z.strictObject({}), output: buyerListingPage },
  piece: { path: '/piece', query: z.strictObject({ slug }), output: buyerPiecePage },
  maker: {
    path: '/maker',
    query: z.strictObject({ artisan: displayOf('artisan') }),
    output: buyerMakerPage,
  },
  verify: {
    path: '/verify',
    query: z.strictObject({ code: z.string().max(40) }),
    output: buyerVerifyResult,
  },
} as const;

export type BuyerOperation = keyof typeof buyerOperations;
export type BuyerQuery<K extends BuyerOperation> = z.input<(typeof buyerOperations)[K]['query']>;
export type BuyerOutput<K extends BuyerOperation> = z.infer<(typeof buyerOperations)[K]['output']>;

/** Only approved delivery profiles can be requested (0148). */
export const BUYER_VIDEO_PATH = '/videos';
export const buyerVideoPath = (asset: string, profile: 'poster' | '480p' | '720p') =>
  BUYER_PREFIX + BUYER_VIDEO_PATH + '/' + asset + '/' + profile;
/** A picture's public copy, served by the BFF until there is a CDN (decision 0040). */
export const BUYER_PICTURE_PATH = '/pictures';
export const buyerPicturePath = (asset: string, profile: string) =>
  `${BUYER_PREFIX}${BUYER_PICTURE_PATH}/${asset}/${profile}`;

// The buyer's shop (stage 3; decision 0096): the bag, the pincode check, addresses, checkout and
// orders, under `/api/buyer/shop`. A guest's bag is SVC-08's holds under a UUID the browser keeps
// (decision 0093); everything else is the signed-in buyer's own.
export const BUYER_SHOP_PATH = '/shop';
/** The stand-in gateway's page, development and tests only (decision 0097). */
export const BUYER_PAY_STAND_IN_PATH = '/pay/stand-in';
/** The most pieces a bag holds (DM-12, SVC-09's MOST_LINES). */
export const BUYER_BAG_MOST = 20;

const pincode = z.string().regex(/^[1-9][0-9]{5}$/);
/** The GST state code, `01` to `38` (DM-12 §03). */
const stateCode = z.string().regex(/^(0[1-9]|[12][0-9]|3[0-8])$/);
const minor = z.string().regex(/^(0|[1-9][0-9]{0,15})$/);
const listingRef = displayOf('listing');
const pieceRef = displayOf('piece');
const guestCart = z.uuidv7();

export const buyerBagLine = z.strictObject({
  piece: pieceRef,
  listing: listingRef,
  /** Null when the listing is no longer shown. */
  card: buyerCard.nullable(),
  /** This bag's hold and when it ends; null when the bag holds it no longer. */
  heldUntil: instant.nullable(),
});
export const buyerBag = z.strictObject({
  /** The guest's own bag ID, kept by the browser; null for a signed-in buyer's bag. */
  guestCart: guestCart.nullable(),
  lines: z.array(buyerBagLine).max(BUYER_BAG_MOST),
});

export const buyerQuote = z.discriminatedUnion('outcome', [
  z.strictObject({
    outcome: z.literal('promised'),
    text: z.string(),
    deliveryEarliest: z.iso.date(),
    deliveryLatest: z.iso.date(),
    pieces: z.array(
      z.strictObject({ listing: listingRef, piece: pieceRef, text: z.string().nullable() }),
    ),
  }),
  z.strictObject({ outcome: z.literal('unserviceable') }),
  z.strictObject({ outcome: z.literal('unknown') }),
]);

/** An address as the buyer types it. The vault holds the words apart from the label, pincode and state. */
export const buyerAddressInput = z.strictObject({
  label: z.enum(['Home', 'Office']).nullable().optional(),
  name: z.string().trim().min(1).max(120),
  line1: z.string().trim().min(1).max(200),
  line2: z.string().trim().max(200).nullable(),
  city: z.string().trim().min(1).max(100),
  /** Ten digits, as an Indian mobile number is dialled at home. */
  phone: z.string().regex(/^[6-9][0-9]{9}$/),
  pincode,
  stateCode,
});
/** What a saved address says, shown back only to its own buyer (decision 0101). */
export const buyerAddressWords = z.strictObject({
  name: z.string(),
  line1: z.string(),
  line2: z.string().nullable(),
  city: z.string(),
  phone: z.string(),
});
export const buyerAddress = z.strictObject({
  label: z.enum(['Home', 'Office']).nullable(),
  address: z.uuidv7(),
  pincode,
  stateCode,
  createdAt: instant,
  /** Null where the vault does not give them back. */
  words: buyerAddressWords.nullable(),
});

/** F-14's claims (DM-12 §09). */
export const returnClaim = z.enum([
  'RET.DAMAGED_IN_TRANSIT',
  'RET.MISDESCRIBED',
  'RET.NATURAL_VARIATION',
  'RET.CHANGED_MIND',
]);

export const buyerOrderState = z.enum([
  'placed',
  'paid',
  'fulfilling',
  'delivered',
  'closed',
  'cancelled',
]);
export const buyerOrder = z.strictObject({
  sampleNotes: z.boolean(),
  order: displayOf('order'),
  state: buyerOrderState,
  placedAt: instant,
  totalMinor: minor,
  lines: z.array(
    z.strictObject({
      lineNo: z.int().positive(),
      piece: pieceRef,
      listing: listingRef,
      priceMinor: minor,
      card: buyerCard.nullable(),
    }),
  ),
  promise: z.strictObject({
    dispatchBy: z.iso.date(),
    deliveryEarliest: z.iso.date(),
    deliveryLatest: z.iso.date(),
    text: z.string(),
  }),
  timeline: z.array(
    z.strictObject({
      kind: z.string(),
      confidence: z.enum(['confirmed', 'reported', 'expected']),
      occurredAt: instant,
      expectedOn: z.iso.date().nullable(),
    }),
  ),
  cancelReason: z.string().nullable(),
  /**
   * The payment, as SVC-10 knows it (decision 0097): none begun, being paid, paid, failed (by whose
   * problem it was), or money gone back.
   */
  payment: z.strictObject({
    state: z.enum(['none', 'paying', 'paid', 'failed', 'refunded', 'partly_refunded']),
    failure: z.enum(['abandoned', 'declined', 'insufficient', 'gateway', 'fraud']).nullable(),
    refundedMinor: minor,
  }),
  /** The buyer's returns (F-14): what they asked, and what became of it. */
  returns: z.array(
    z.strictObject({
      piece: pieceRef,
      claim: returnClaim,
      state: z.enum(['requested', 'approved', 'declined', 'received', 'refunded', 'closed']),
      requestedAt: instant,
      decidedAt: instant.nullable(),
      reasoning: z.string().nullable(),
      receivedAt: instant.nullable(),
    }),
  ),
  isSample: z.boolean(),
});

/** Pay began: the order, and the page the browser goes to, the gateway's or its stand-in's. */
export const buyerPaying = z.strictObject({
  order: buyerOrder,
  url: z.url(),
});
export type BuyerPaying = z.infer<typeof buyerPaying>;

/** What the pages send. */
export const buyerShopInput = {
  add: z.strictObject({ listing: listingRef }),
  remove: z.strictObject({ piece: pieceRef }),
  guestAdd: z.strictObject({ guestCart: guestCart.nullable(), listing: listingRef }),
  guestRemove: z.strictObject({ guestCart, piece: pieceRef }),
  merge: z.strictObject({ guestCart, listings: z.array(listingRef).max(BUYER_BAG_MOST) }),
  address: buyerAddressInput,
  retire: z.strictObject({ address: z.uuidv7() }),
  checkout: z.strictObject({ address: z.uuidv7() }),
  pay: z.strictObject({ order: displayOf('order') }),
  return: z.strictObject({
    order: displayOf('order'),
    piece: pieceRef,
    claim: returnClaim,
    note: z.string().trim().min(1).max(500).optional(),
  }),
} as const;

/** What the pages ask by query. */
export const buyerShopQuery = {
  guestBag: z.strictObject({ cart: guestCart, listings: z.string().max(BUYER_BAG_MOST * 40) }),
  quote: z.strictObject({ pincode, listings: z.string().max(BUYER_BAG_MOST * 40) }),
  order: z.strictObject({ order: displayOf('order') }),
} as const;

export type BuyerBag = z.infer<typeof buyerBag>;
export type BuyerQuote = z.infer<typeof buyerQuote>;
export type BuyerAddress = z.infer<typeof buyerAddress>;
export type BuyerAccount = z.infer<typeof buyerAccount>;
export type BuyerAddressInput = z.infer<typeof buyerAddressInput>;
export type BuyerOrder = z.infer<typeof buyerOrder>;

/** A refusal the shop's pages word for the buyer: the problem's `code`. */
export type BuyerShopProblem =
  | 'ORDER.BAD_ADDRESS'
  | 'ORDER.BAD_PINCODE'
  | 'ORDER.UNKNOWN_ADDRESS'
  | 'ORDER.NOT_LISTED'
  | 'ORDER.NOT_AVAILABLE'
  | 'ORDER.EMPTY_CART'
  | 'ORDER.TOO_MANY'
  | 'ORDER.NO_PRICE'
  | 'ORDER.UNSERVICEABLE'
  | 'ORDER.CART_CHANGED'
  | 'ORDER.UNKNOWN_ORDER'
  | 'ORDER.NOT_PROMISABLE'
  | 'ORDER.HOLD_ENDED'
  | 'ORDER.NOT_PAYABLE'
  | 'ORDER.PAYMENT_UNAVAILABLE'
  | 'ORDER.STILL_PAYING'
  | 'ORDER.NOT_RETURNABLE'
  | 'ORDER.RETURN_WINDOW_OVER'
  | 'ORDER.RETURN_EXISTS'
  | 'AUTH.SESSION_OVER';
