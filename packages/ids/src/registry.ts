/**
 * The display-ID prefix registry, DM-00 §06 (revision 2.5), thirty-five prefixes.
 *
 * The registry is only ever edited in DM-00. A prefix that is missing here is a data-model
 * request (docs/data-model/REQUESTS.md), never a local addition.
 */
export const PREFIX_REGISTRY = {
  artisan: { entity: 'Artisan', doc: 'DM-05' },
  piece: { entity: 'Piece', doc: 'DM-06' },
  sibset: { entity: 'Sibling set', doc: 'DM-06' },
  prov: { entity: 'Provenance event', doc: 'DM-07' },
  batch: { entity: 'Cluster batch', doc: 'DM-08' },
  qc: { entity: 'QC attempt', doc: 'DM-09' },
  lot: { entity: 'Supply lot', doc: 'DM-09' },
  supply: { entity: 'Supply item', doc: 'DM-09' },
  listing: { entity: 'Listing', doc: 'DM-10' },
  craft: { entity: 'Craft', doc: 'DM-10' },
  coll: { entity: 'Collection', doc: 'DM-10' },
  resv: { entity: 'Reservation', doc: 'DM-11' },
  user: { entity: 'User', doc: 'DM-02' },
  pay: { entity: 'Payment intent', doc: 'DM-04' },
  // Payout, not purchase order: a purchase order takes no prefix (DM-00 §06).
  po: { entity: 'Payout', doc: 'DM-03' },
  dsar: { entity: 'Rights request', doc: 'DM-01' },
  order: { entity: 'Order', doc: 'DM-12' },
  shipment: { entity: 'Shipment', doc: 'DM-12' },
  corp: { entity: 'Corporate account', doc: 'DM-13' },
  quote: { entity: 'Quote', doc: 'DM-13' },
  corpord: { entity: 'Corporate order', doc: 'DM-13' },
  coupon: { entity: 'Coupon', doc: 'DM-14' },
  theme: { entity: 'Theme', doc: 'DM-14' },
  notif: { entity: 'Notification', doc: 'DM-16' },
  article: { entity: 'Help article', doc: 'DM-16' },
  asset: { entity: 'Media asset', doc: 'DM-15' },
  ticket: { entity: 'Support ticket', doc: 'DM-16' },
  audit: { entity: 'Audit record', doc: 'DM-17' },
  saga: { entity: 'Saga instance', doc: 'DM-18' },
  comm: { entity: 'Commission', doc: 'DM-18' },
  evt: { entity: 'Event', doc: 'DM-00 §16' },
  req: { entity: 'Correlation', doc: 'DM-00 §16' },
  tok: { entity: 'Vault token', doc: 'DM-00 §14' },
  rule: { entity: 'Rule version', doc: 'DM-00 §19' },
  principal: { entity: 'Principal', doc: 'DM-01' },
} as const;

export type Prefix = keyof typeof PREFIX_REGISTRY;

export function isPrefix(text: string): text is Prefix {
  return Object.hasOwn(PREFIX_REGISTRY, text);
}
