import type { Prefix } from '@kalakar/ids';

/**
 * Every topic and event, with the display-ID prefixes that may key it: DM-18 §13 (v1.2), twenty
 * topics and 108 events, plus the website enquiry (0113). Who consumes each is wired when a service is built (plan §B7).
 *
 * `'*'` marks PostingRecorded, which DM-03 keys by the aggregate of the event it records.
 */
export const CATALOGUE = {
  'kalakar.identity.user.v1': {
    UserRegistered: ['user'],
    RoleGranted: ['user'],
    RoleRevoked: ['user'],
    MfaEnrolled: ['user'],
    InvitationAccepted: ['user'],
    StepUpPerformed: ['user'],
  },
  'kalakar.supply.artisan.v1': {
    ArtisanVerified: ['artisan'],
    ArtisanStatusChanged: ['artisan'],
    PayoutRateChanged: ['artisan'],
    AgreementSigned: ['artisan'],
    PublicProfileChanged: ['artisan'],
    ReliabilityRecomputed: ['artisan'],
  },
  'kalakar.supply.piece.v1': {
    PieceCreated: ['piece'],
    PieceListed: ['piece'],
    PieceStateChanged: ['piece'],
    PieceLocationChanged: ['piece'],
    PieceRetired: ['piece'],
    SiblingSetChanged: ['sibset'],
    PieceReadyReported: ['piece'],
  },
  'kalakar.supply.batch.v1': {
    BatchSealed: ['batch'],
    BatchDispatched: ['batch'],
    BatchArrived: ['batch'],
    BatchReconciled: ['batch'],
    DiscrepancyRaised: ['batch'],
    ClusterCalendarChanged: ['batch'],
    // Keyed by the consignment's owner, a shipment or a corporate order.
    ConsignmentStatusChanged: ['shipment', 'corpord'],
  },
  'kalakar.supply.hub.v1': {
    ItemReceived: ['piece'],
    QCPassed: ['piece'],
    QCFailed: ['piece'],
    ItemPacked: ['piece'],
    ItemDispatched: ['piece'],
    DamageRecorded: ['piece'],
  },
  'kalakar.supply.stock.v1': {
    StockReceived: ['lot'],
    StockIssued: ['lot'],
    StockAdjusted: ['lot'],
    LotExpired: ['lot'],
    ReorderPointBreached: ['supply'],
  },
  'kalakar.supply.provenance.v1': {
    VerificationReferenceMinted: ['prov'],
    ProvenanceRecorded: ['prov'],
  },
  'kalakar.demand.catalogue.v1': {
    ListingPublished: ['listing'],
    ListingUpdated: ['listing'],
    ListingUnpublished: ['listing'],
    CraftUpdated: ['craft'],
    CraftMerged: ['craft'],
    CraftSplit: ['craft'],
    CollectionChanged: ['coll'],
  },
  'kalakar.demand.availability.v1': {
    PiecesReserved: ['resv'],
    ReservationConfirmed: ['resv'],
    ReservationExpired: ['resv'],
    ReservationReleased: ['resv'],
    ConfidenceChanged: ['piece', 'sibset'],
  },
  'kalakar.demand.order.v1': {
    OrderPlaced: ['order'],
    OrderPaid: ['order'],
    OrderCancelled: ['order'],
    OrderDelivered: ['order'],
    ReturnRequested: ['order'],
    ReturnReceived: ['order'],
    OrderClosed: ['order'],
  },
  'kalakar.demand.corporate.v1': {
    GiftingEnquiryReceived: ['req'],
    QuoteRequested: ['quote'],
    QuoteApproved: ['quote'],
    CorporateOrderConfirmed: ['corpord'],
    ComponentsCommitted: ['corpord'],
    CorporateOrderDelivered: ['corpord'],
    CorporateOrderCancelled: ['corpord'],
    ImpactReportGenerated: ['corpord'],
  },
  'kalakar.demand.campaign.v1': {
    CouponPublished: ['coupon'],
    RedemptionReserved: ['coupon'],
    RedemptionConfirmed: ['coupon'],
    RedemptionReleased: ['coupon'],
    ThemeActivated: ['theme'],
  },
  'kalakar.demand.commission.v1': {
    CommissionRequested: ['comm'],
    CommissionQuoted: ['comm'],
    CommissionAccepted: ['comm'],
    CommissionDateRevised: ['comm'],
    CommissionCompleted: ['comm'],
    CommissionClosed: ['comm'],
  },
  'kalakar.money.payment.v1': {
    PaymentCaptured: ['pay'],
    PaymentFailed: ['pay'],
    InvoiceIssued: ['pay'],
    CreditNoteIssued: ['pay'],
    RefundCompleted: ['pay'],
    SettlementReconciled: ['pay'],
  },
  'kalakar.money.payout.v1': {
    PayoutScheduled: ['po'],
    PayoutReleased: ['po'],
    PayoutFailed: ['po'],
    AdvanceIssued: ['po'],
    ReserveShortfallForecast: ['po'],
    PostingRecorded: ['*'],
  },
  'kalakar.platform.audit.v1': { AuditRecorded: ['audit'] },
  'kalakar.platform.notification.v1': {
    NotificationQueued: ['notif'],
    NotificationSent: ['notif'],
    NotificationFailed: ['notif'],
  },
  'kalakar.platform.support.v1': {
    TicketOpened: ['ticket'],
    TicketEscalated: ['ticket'],
    SlaBreached: ['ticket'],
    CsatRecorded: ['ticket'],
    HelpArticlePublished: ['article'],
    HelpArticleWithdrawn: ['article'],
    TicketClosed: ['ticket'],
  },
  'kalakar.platform.privacy.v1': {
    ConsentRecorded: ['principal'],
    ConsentWithdrawn: ['principal'],
    ErasureRequested: ['principal'],
    ErasureCompleted: ['principal'],
    ExportCompleted: ['principal'],
  },
  'kalakar.platform.media.v1': {
    AssetApproved: ['asset'],
    AssetRejected: ['asset'],
    AssetWithdrawn: ['asset'],
    AssetErased: ['asset'],
  },
} as const satisfies Record<string, Record<string, readonly (Prefix | '*')[]>>;

export type Topic = keyof typeof CATALOGUE;

export const TOPICS = Object.keys(CATALOGUE) as readonly Topic[];

export function isTopic(text: string): text is Topic {
  return Object.hasOwn(CATALOGUE, text);
}

/** The prefixes that may key an event, or undefined when the catalogue has no such event. */
export function keyPrefixes(
  topic: Topic,
  eventType: string,
): readonly (Prefix | '*')[] | undefined {
  const events: Readonly<Record<string, readonly (Prefix | '*')[]>> = CATALOGUE[topic];
  return Object.hasOwn(events, eventType) ? events[eventType] : undefined;
}
