// DM-00 §15, §16 and DM-18 §13: the envelope, the catalogue, a schema per event, and the
// additive-only rule. A service adds its own events here when it is built.
export { ALL_EVENTS, archivedForm } from './all.js';
export { AuditRecorded } from './audit-recorded.js';
export { canonicalRecord, chainHash, type CanonicalField } from './canonical.js';
export { CATALOGUE, TOPICS, isTopic, keyPrefixes, type Topic } from './catalogue.js';
export { incompatibilities } from './compatibility.js';
export {
  EventRegistry,
  defineEvent,
  type AnyEventDefinition,
  type EventDefinition,
  type EventSpec,
} from './define.js';
export {
  ENVELOPE_SCHEMA_VERSION,
  FIELD_OBSERVED,
  actorSchema,
  buildEnvelope,
  checkAgainstCatalogue,
  envelopeJsonSchema,
  eventRef,
  parseEnvelope,
  rfc3339,
  type Envelope,
  type EnvelopeDraft,
  type EnvelopeInput,
  type EventContext,
} from './envelope.js';
export { EventError, type EventErrorCode } from './errors.js';
export {
  ConsentRecorded,
  ConsentWithdrawn,
  ErasureCompleted,
  ErasureRequested,
  ExportCompleted,
} from './privacy.js';
export {
  InvitationAccepted,
  MfaEnrolled,
  RoleGranted,
  RoleRevoked,
  StepUpPerformed,
  UserRegistered,
} from './identity.js';
export {
  ARTISAN_TOPIC,
  AgreementSigned,
  ArtisanStatusChanged,
  ArtisanVerified,
  PayoutRateChanged,
  PROFILE_WITHHELD_REASONS,
  PublicProfileChanged,
  ReliabilityRecomputed,
} from './artisan.js';
export { AssetApproved, AssetRejected, AssetWithdrawn, MEDIA_TOPIC } from './media.js';
export {
  PIECE_TOPIC,
  PieceCreated,
  PieceListed,
  PieceLocationChanged,
  PieceReadyReported,
  PieceRetired,
  PieceStateChanged,
} from './piece.js';
export {
  CATALOGUE_TOPIC,
  CollectionChanged,
  CraftUpdated,
  ListingPublished,
  ListingUnpublished,
  ListingUpdated,
} from './listing.js';
export {
  BATCH_TOPIC,
  BatchArrived,
  BatchDispatched,
  BatchReconciled,
  BatchSealed,
  ConsignmentStatusChanged,
  DiscrepancyRaised,
} from './batch.js';
export {
  HUB_TOPIC,
  DamageRecorded,
  ItemDispatched,
  ItemPacked,
  ItemReceived,
  QCFailed,
  QCPassed,
} from './hub.js';
export {
  FAILURE_CLASSES,
  PAYMENT_TOPIC,
  CreditNoteIssued,
  InvoiceIssued,
  PaymentCaptured,
  PaymentFailed,
  RefundCompleted,
  SettlementReconciled,
  type FailureClass,
} from './payment.js';
export {
  ORDER_TOPIC,
  OrderCancelled,
  OrderClosed,
  OrderDelivered,
  OrderPaid,
  OrderPlaced,
  ReturnReceived,
  ReturnRequested,
} from './order.js';
export {
  AVAILABILITY_TOPIC,
  ConfidenceChanged,
  PiecesReserved,
  ReservationConfirmed,
  ReservationExpired,
  ReservationReleased,
} from './availability.js';
export {
  PAYOUT_TOPIC,
  PayoutFailed,
  PayoutReleased,
  PayoutScheduled,
  PostingRecorded,
  ReserveShortfallForecast,
} from './payout.js';
export {
  NOTIFICATION_TOPIC,
  NotificationFailed,
  NotificationQueued,
  NotificationSent,
} from './notification.js';
export {
  PROVENANCE_EVENT_TYPES,
  PROVENANCE_TOPIC,
  ProvenanceRecorded,
  VerificationReferenceMinted,
  type ProvenanceEventType,
} from './provenance.js';
export { GiftingEnquiryReceived } from './corporate.js';
